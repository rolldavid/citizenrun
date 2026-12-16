// Oklahoma's parse context for the ok-sbe adapter and contest-map tests. The congressional,
// U.S. Senate and legislative offices are rows copied unchanged from the OK stage output s02-known
// (read on 2026-12-15). The pipeline's home held no s04-expand or s05-deadlines output for Oklahoma
// yet, so every other office, every election and every track is a row the expand and deadlines
// stages give when run in memory (the pilot harness) over the statewide, counties and courts
// families' saved units with the merged template and the registered rules module, as of
// 2026-04-06, the day the book was last modified, when the 2026 contests its candidates filed for
// were still ahead. Only the rows the cases need are kept, with their 2026 elections and tracks;
// jurisdictions and districts are those of the kept offices. Officeholders are not read by the
// adapter and are left empty.
import type { ParseContext } from '../../../types.ts';

export const okSbeParseContext: ParseContext = {
  "state": "OK",
  "today": "2026-04-06",
  "checkedAt": "2026-04-06T12:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:173324",
      "kind": "county",
      "name": "Cimarron County",
      "parentKey": null
    },
    {
      "key": "census:193931",
      "kind": "county",
      "name": "Oklahoma County",
      "parentKey": null
    },
    {
      "key": "state:OK",
      "kind": "state",
      "name": "Oklahoma",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "tiger:county:40025",
      "jurisdictionKey": "census:173324",
      "name": "Cimarron County"
    },
    {
      "key": "tiger:county:40109",
      "jurisdictionKey": "census:193931",
      "name": "Oklahoma County"
    },
    {
      "key": "tiger:state:40",
      "jurisdictionKey": "state:OK",
      "name": "Oklahoma"
    }
  ],
  "offices": [
    {
      "slug": "ok-oklahoma-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:cd:4001",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-governor-of-oklahoma",
      "title": "Governor of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-lieutenant-governor-of-oklahoma",
      "title": "Lieutenant Governor of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-state-auditor-and-inspector-of-oklahoma",
      "title": "State Auditor and Inspector of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-attorney-general-of-oklahoma",
      "title": "Attorney General of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-state-treasurer-of-oklahoma",
      "title": "State Treasurer of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "title": "State Superintendent of Public Instruction",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-commissioner-of-labor-of-oklahoma",
      "title": "Commissioner of Labor of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "labor-commissioner",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-insurance-commissioner-of-oklahoma",
      "title": "Insurance Commissioner of Oklahoma",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "insurance-commissioner",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-corporation-commissioner",
      "title": "Corporation Commissioner",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:state:40",
      "officeTypeId": "utility-commission",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-county-district-judge-district-7-office-5",
      "title": "District Judge, District 7, Office 5",
      "jurisdictionKey": "census:193931",
      "districtKey": "tiger:county:40109",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-cimarron-county-associate-district-judge",
      "title": "Cimarron County Associate District Judge",
      "jurisdictionKey": "census:173324",
      "districtKey": "tiger:county:40025",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-district-attorney-district-1",
      "title": "District Attorney, District 1",
      "jurisdictionKey": "state:OK",
      "districtKey": "county_union:OK:da-district-1",
      "officeTypeId": "district-attorney",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-state-senate-district-17",
      "title": "State Senate District 17",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:sldu:40017",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ok-oklahoma-state-house-district-24",
      "title": "State House District 24",
      "jurisdictionKey": "state:OK",
      "districtKey": "tiger:sldl:40024",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "ok-attorney-general-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-attorney-general-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-attorney-general-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-attorney-general-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-attorney-general-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-attorney-general-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-attorney-general-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-attorney-general-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-commissioner-of-labor-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-commissioner-of-labor-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-governor-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-governor-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-governor-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-governor-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-governor-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-governor-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-governor-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-governor-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-insurance-commissioner-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-insurance-commissioner-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-lieutenant-governor-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-lieutenant-governor-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-06-16|primary|democratic",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-06-16|primary|libertarian",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-06-16|primary|republican",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-oklahoma-corporation-commissioner|2026-11-03|general|",
      "officeSlug": "ok-oklahoma-corporation-commissioner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-06-16|primary|democratic",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-06-16|primary|libertarian",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-06-16|primary|republican",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-oklahoma-state-superintendent-of-public-instruction|2026-11-03|general|",
      "officeSlug": "ok-oklahoma-state-superintendent-of-public-instruction",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-oklahoma-u-s-representative-congressional-district-1|2026-11-03|general|",
      "officeSlug": "ok-oklahoma-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-oklahoma-u-s-senator-class-2|2026-11-03|general|",
      "officeSlug": "ok-oklahoma-u-s-senator-class-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-state-auditor-and-inspector-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-state-auditor-and-inspector-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-06-16|primary|democratic",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-06-16|primary|libertarian",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-06-16|primary|republican",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-state-treasurer-of-oklahoma|2026-11-03|general|",
      "officeSlug": "ok-state-treasurer-of-oklahoma",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-cimarron-county-associate-district-judge|2026-06-16|primary|",
      "officeSlug": "ok-cimarron-county-associate-district-judge",
      "date": "2026-06-16",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ok-cimarron-county-associate-district-judge|2026-11-03|general|",
      "officeSlug": "ok-cimarron-county-associate-district-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-oklahoma-county-district-judge-district-7-office-5|2026-06-16|primary|",
      "officeSlug": "ok-oklahoma-county-district-judge-district-7-office-5",
      "date": "2026-06-16",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ok-oklahoma-county-district-judge-district-7-office-5|2026-11-03|general|",
      "officeSlug": "ok-oklahoma-county-district-judge-district-7-office-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-06-16|primary|democratic",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-06-16|primary|libertarian",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "libertarian"
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-06-16|primary|republican",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-06-16",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-08-25|primary_runoff|democratic",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "democratic"
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-08-25|primary_runoff|libertarian",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "libertarian"
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-08-25|primary_runoff|republican",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-08-25",
      "kind": "primary_runoff",
      "party": "republican"
    },
    {
      "key": "ok-oklahoma-district-attorney-district-1|2026-11-03|general|",
      "officeSlug": "ok-oklahoma-district-attorney-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "ok-attorney-general-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-attorney-general-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-attorney-general-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-attorney-general-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-commissioner-of-labor-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-commissioner-of-labor-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-commissioner-of-labor-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-commissioner-of-labor-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-governor-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-governor-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-governor-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-governor-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-insurance-commissioner-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-insurance-commissioner-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-insurance-commissioner-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-insurance-commissioner-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-lieutenant-governor-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-lieutenant-governor-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-lieutenant-governor-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-lieutenant-governor-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-corporation-commissioner|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-corporation-commissioner|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-corporation-commissioner|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-corporation-commissioner|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-state-superintendent-of-public-instruction|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-state-superintendent-of-public-instruction|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-state-superintendent-of-public-instruction|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-state-superintendent-of-public-instruction|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-auditor-and-inspector-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-auditor-and-inspector-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-auditor-and-inspector-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-auditor-and-inspector-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-treasurer-of-oklahoma|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-treasurer-of-oklahoma|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-treasurer-of-oklahoma|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-state-treasurer-of-oklahoma|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-cimarron-county-associate-district-judge|2026-06-16|primary|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-county-district-judge-district-7-office-5|2026-06-16|primary|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-district-attorney-district-1|2026-06-16|primary|democratic",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-district-attorney-district-1|2026-06-16|primary|libertarian",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-district-attorney-district-1|2026-06-16|primary|republican",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    },
    {
      "electionKey": "ok-oklahoma-district-attorney-district-1|2026-11-03|general|",
      "opensOn": "2026-04-01",
      "closesOn": "2026-04-03"
    }
  ],
  "officeholders": []
};
