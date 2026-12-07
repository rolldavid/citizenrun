// The Texas rows the finance-registration contest-map and election tests place filings against: the
// state, its statewide executive offices and three district judgeships with their elections, copied
// unchanged from the TX stage outputs read on 2026-12-07 (s01-base, s04-expand). `today` is a day
// before the 2026 general, so the fixture index's 2026 registrations are still ahead.
import type { ParseContext } from '../../../types.ts';

export const txFinanceParseContext: ParseContext = {
  "state": "TX",
  "today": "2026-06-01",
  "checkedAt": "2026-06-01T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:TX",
      "kind": "state",
      "name": "Texas",
      "parentKey": null
    }
  ],
  "districts": [],
  "offices": [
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
      "slug": "tx-texas-commissioner-of-the-general-land-office",
      "title": "Commissioner of the General Land Office",
      "jurisdictionKey": "state:TX",
      "districtKey": "tiger:state:48",
      "officeTypeId": "oil-gas-land-commission",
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
      "slug": "tx-texas-district-judge-133rd-judicial-district",
      "title": "District Judge, 133rd Judicial District",
      "jurisdictionKey": "state:TX",
      "districtKey": "county_union:TX:harris-county",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-district-judge-13th-judicial-district",
      "title": "District Judge, 13th Judicial District",
      "jurisdictionKey": "state:TX",
      "districtKey": "county_union:TX:navarro-county",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "tx-texas-district-judge-3rd-judicial-district",
      "title": "District Judge, 3rd Judicial District",
      "jurisdictionKey": "state:TX",
      "districtKey": "county_union:TX:judicial-district-3",
      "officeTypeId": "trial-judge",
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
    }
  ],
  "elections": [
    {
      "key": "tx-texas-attorney-general|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-attorney-general",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-attorney-general|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-attorney-general",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-attorney-general|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-attorney-general",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-attorney-general|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-attorney-general",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-attorney-general|2026-11-03|general|",
      "officeSlug": "tx-texas-attorney-general",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-commissioner-of-the-general-land-office|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-commissioner-of-the-general-land-office",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-commissioner-of-the-general-land-office|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-commissioner-of-the-general-land-office",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-commissioner-of-the-general-land-office|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-commissioner-of-the-general-land-office",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-commissioner-of-the-general-land-office|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-commissioner-of-the-general-land-office",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-commissioner-of-the-general-land-office|2026-11-03|general|",
      "officeSlug": "tx-texas-commissioner-of-the-general-land-office",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "tx-texas-comptroller-of-public-accounts|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-comptroller-of-public-accounts",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-comptroller-of-public-accounts|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-comptroller-of-public-accounts",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-comptroller-of-public-accounts|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-comptroller-of-public-accounts",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-comptroller-of-public-accounts|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-comptroller-of-public-accounts",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-comptroller-of-public-accounts|2026-11-03|general|",
      "officeSlug": "tx-texas-comptroller-of-public-accounts",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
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
      "key": "tx-texas-lieutenant-governor|2026-03-03|primary|democratic",
      "officeSlug": "tx-texas-lieutenant-governor",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "tx-texas-lieutenant-governor|2026-03-03|primary|republican",
      "officeSlug": "tx-texas-lieutenant-governor",
      "date": "2026-03-03",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "tx-texas-lieutenant-governor|2026-05-26|primary_runoff|democratic",
      "officeSlug": "tx-texas-lieutenant-governor",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "tx-texas-lieutenant-governor|2026-05-26|primary_runoff|republican",
      "officeSlug": "tx-texas-lieutenant-governor",
      "date": "2026-05-26",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "tx-texas-lieutenant-governor|2026-11-03|general|",
      "officeSlug": "tx-texas-lieutenant-governor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
