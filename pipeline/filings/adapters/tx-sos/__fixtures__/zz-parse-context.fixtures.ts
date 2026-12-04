// Texas's parse context for the tx-sos contest-map and election tests: rows copied unchanged from
// the TX stage outputs of 2026-12-02 (jurisdictions and districts from s01-base, s02-coops and s04-expand;
// offices from s04-expand and, for the congressional and legislative seats, s02-known; elections from
// s04-expand). Only the rows the cases need are kept; `today` is the run date of those outputs.
import type { ParseContext } from '../../../types.ts';

export const txParseContext: ParseContext = {
  "state": "TX",
  "today": "2026-12-02",
  "checkedAt": "2026-12-02T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:TX",
      "kind": "state",
      "name": "Texas",
      "parentKey": null
    },
    {
      "key": "census:175891",
      "kind": "county",
      "name": "Harris County",
      "parentKey": null
    },
    {
      "key": "party:TX:48201:democratic",
      "kind": "party",
      "name": "Harris County Democratic Party",
      "parentKey": null
    },
    {
      "key": "party:TX:48201:republican",
      "kind": "party",
      "name": "Harris County Republican Party",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:cd:4807",
      "jurisdictionKey": "state:TX",
      "name": "Congressional District 7"
    },
    {
      "key": "tiger:county:48201",
      "jurisdictionKey": "census:175891",
      "name": "Harris County"
    },
    {
      "key": "tiger:sldl:48134",
      "jurisdictionKey": "state:TX",
      "name": "State House District 134"
    },
    {
      "key": "tiger:sldu:48015",
      "jurisdictionKey": "state:TX",
      "name": "State Senate District 15"
    },
    {
      "key": "tiger:state:48",
      "jurisdictionKey": "state:TX",
      "name": "Texas"
    },
    {
      "key": "county_approx:party:TX:48201:democratic",
      "jurisdictionKey": "party:TX:48201:democratic",
      "name": "Harris County Democratic Party"
    },
    {
      "key": "county_approx:party:TX:48201:republican",
      "jurisdictionKey": "party:TX:48201:republican",
      "name": "Harris County Republican Party"
    },
    {
      "key": "parent_fallback:census:175891:precinct-1",
      "jurisdictionKey": "census:175891",
      "name": "Harris County Precinct 1"
    },
    {
      "key": "parent_fallback:census:175891:precinct-2",
      "jurisdictionKey": "census:175891",
      "name": "Harris County Precinct 2"
    }
  ],
  "offices": [
    {
      "slug": "tx-texas-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-u-s-representative-congressional-district-7",
      "title": "U.S. Representative, Congressional District 7",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:cd:4807",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-state-senate-district-15",
      "title": "State Senator, District 15",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:sldu:48015",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-state-house-district-134",
      "title": "State Representative, District 134",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:sldl:48134",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-governor",
      "title": "Governor",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-lieutenant-governor",
      "title": "Lieutenant Governor",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-attorney-general",
      "title": "Attorney General",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-comptroller-of-public-accounts",
      "title": "Comptroller of Public Accounts",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-commissioner-of-the-general-land-office",
      "title": "Commissioner of the General Land Office",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "oil-gas-land-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-judge",
      "title": "Harris County Judge",
      "jurisdictionKey": "census:175891",
      "districtKey": "tiger:county:48201",
      "officeTypeId": "county-executive",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-commissioner-precinct-1",
      "title": "Harris County Commissioner, Precinct 1",
      "jurisdictionKey": "census:175891",
      "districtKey": "parent_fallback:census:175891:precinct-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-commissioner-precinct-2",
      "title": "Harris County Commissioner, Precinct 2",
      "jurisdictionKey": "census:175891",
      "districtKey": "parent_fallback:census:175891:precinct-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-clerk",
      "title": "Harris County Clerk",
      "jurisdictionKey": "census:175891",
      "districtKey": "tiger:county:48201",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-district-clerk",
      "title": "Harris County District Clerk",
      "jurisdictionKey": "census:175891",
      "districtKey": "tiger:county:48201",
      "officeTypeId": "county-row-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-sheriff",
      "title": "Harris County Sheriff",
      "jurisdictionKey": "census:175891",
      "districtKey": "tiger:county:48201",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-tax-assessor-collector",
      "title": "Harris County Tax Assessor-Collector",
      "jurisdictionKey": "census:175891",
      "districtKey": "tiger:county:48201",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-democratic-party-precinct-chair",
      "title": "Harris County Democratic Party Precinct Chair",
      "jurisdictionKey": "party:TX:48201:democratic",
      "districtKey": "county_approx:party:TX:48201:democratic",
      "officeTypeId": "party-precinct-committee",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-republican-party-precinct-chair",
      "title": "Harris County Republican Party Precinct Chair",
      "jurisdictionKey": "party:TX:48201:republican",
      "districtKey": "county_approx:party:TX:48201:republican",
      "officeTypeId": "party-precinct-committee",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-democratic-party-county-chair",
      "title": "Harris County Democratic Party County Chair",
      "jurisdictionKey": "party:TX:48201:democratic",
      "districtKey": "county_approx:party:TX:48201:democratic",
      "officeTypeId": "party-committee",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-harris-county-republican-party-county-chair",
      "title": "Harris County Republican Party County Chair",
      "jurisdictionKey": "party:TX:48201:republican",
      "districtKey": "county_approx:party:TX:48201:republican",
      "officeTypeId": "party-committee",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "tx-harris-county-democratic-party-precinct-chair|2026-03-03|primary|democratic",
      "officeSlug": "tx-harris-county-democratic-party-precinct-chair",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-harris-county-democratic-party-precinct-chair|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-harris-county-democratic-party-precinct-chair",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-harris-county-democratic-party-precinct-chair|2028-03-07|primary|democratic",
      "officeSlug": "tx-harris-county-democratic-party-precinct-chair",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-harris-county-democratic-party-precinct-chair|2028-05-23|primary_runoff|democratic",
      "officeSlug": "tx-harris-county-democratic-party-precinct-chair",
      "date": "2028-05-23",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-harris-county-republican-party-precinct-chair|2026-03-03|primary|republican",
      "officeSlug": "tx-harris-county-republican-party-precinct-chair",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-harris-county-republican-party-precinct-chair|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-harris-county-republican-party-precinct-chair",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-harris-county-republican-party-precinct-chair|2028-03-07|primary|republican",
      "officeSlug": "tx-harris-county-republican-party-precinct-chair",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-harris-county-republican-party-precinct-chair|2028-05-23|primary_runoff|republican",
      "officeSlug": "tx-harris-county-republican-party-precinct-chair",
      "date": "2028-05-23",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-governor|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-governor",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-governor|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-governor",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-governor|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-governor",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-governor|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-governor",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-governor|2026-11-03|general|",
      "officeSlug": "tx-texas-governor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-state-house-district-134|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-state-house-district-134|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-state-house-district-134|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-state-house-district-134|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-state-house-district-134|2026-11-03|general|",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-state-house-district-134|2028-03-07|primary|democratic",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-state-house-district-134|2028-03-07|primary|republican",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2028-03-07",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-state-house-district-134|2028-05-23|primary_runoff|democratic",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2028-05-23",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-state-house-district-134|2028-05-23|primary_runoff|republican",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2028-05-23",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-state-house-district-134|2028-11-07|general|",
      "officeSlug": "tx-texas-state-house-district-134",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-u-s-senator-class-1|2030-11-05|general|",
      "officeSlug": "tx-texas-u-s-senator-class-1",
      "date": "2030-11-05",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-u-s-senator-class-2|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-u-s-senator-class-2",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-u-s-senator-class-2|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-u-s-senator-class-2",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-u-s-senator-class-2|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-u-s-senator-class-2",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-u-s-senator-class-2|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-u-s-senator-class-2",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "tx-texas-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-u-s-senator-class-2|2032-11-02|general|",
      "officeSlug": "tx-texas-u-s-senator-class-2",
      "date": "2032-11-02",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
