// California's parse context for the ca-sos tests: rows copied unchanged from the CA stage outputs
// read on 2026-12-05 (offices from s04-expand and, for the congressional and legislative seats and
// the two U.S. Senate seats, s02-known; elections from s04-expand; tracks from s05-deadlines;
// districts from s04-expand where it holds them). Only the rows the cases need are kept; today is the
// list fixture's date.
import type { ParseContext } from '../../../types.ts';

export const caParseContext: ParseContext = {
  "state": "CA",
  "today": "2026-12-05",
  "checkedAt": "2026-12-05T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:CA",
      "kind": "state",
      "name": "California",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "parent_fallback:state:CA:district-1",
      "jurisdictionKey": "state:CA",
      "name": "California District 1"
    }
  ],
  "offices": [
    {
      "slug": "ca-california-assembly-district-14",
      "title": "Member of the Assembly, District 14",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:sldl:06014",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-assembly-district-7",
      "title": "Member of the Assembly, District 7",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:sldl:06007",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-attorney-general",
      "title": "Attorney General",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-controller",
      "title": "Controller",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-governor",
      "title": "Governor",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-insurance-commissioner",
      "title": "Insurance Commissioner",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "insurance-commissioner",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-lieutenant-governor",
      "title": "Lieutenant Governor",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-member-state-board-of-equalization-district-1",
      "title": "Member, State Board of Equalization, District 1",
      "jurisdictionKey": "state:CA",
      "districtKey": "parent_fallback:state:CA:district-1",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-secretary-of-state",
      "title": "Secretary of State",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-state-senate-district-2",
      "title": "State Senator, District 2",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:sldu:06002",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-superintendent-of-public-instruction",
      "title": "Superintendent of Public Instruction",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-treasurer",
      "title": "Treasurer",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:cd:0601",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-u-s-representative-congressional-district-14",
      "title": "U.S. Representative, Congressional District 14",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:cd:0614",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "ca-california-u-s-senator-class-3",
      "title": "U.S. Senator, Class 3",
      "jurisdictionKey": "state:CA",
      "districtKey": "tiger:state:06",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "ca-california-assembly-district-14|2026-06-02|primary|",
      "officeSlug": "ca-california-assembly-district-14",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-14|2026-11-03|general|",
      "officeSlug": "ca-california-assembly-district-14",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-14|2028-03-07|primary|",
      "officeSlug": "ca-california-assembly-district-14",
      "date": "2028-03-07",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-14|2028-11-07|general|",
      "officeSlug": "ca-california-assembly-district-14",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-7|2026-06-02|primary|",
      "officeSlug": "ca-california-assembly-district-7",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-7|2026-11-03|general|",
      "officeSlug": "ca-california-assembly-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-7|2028-03-07|primary|",
      "officeSlug": "ca-california-assembly-district-7",
      "date": "2028-03-07",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-assembly-district-7|2028-11-07|general|",
      "officeSlug": "ca-california-assembly-district-7",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-attorney-general|2026-06-02|primary|",
      "officeSlug": "ca-california-attorney-general",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-attorney-general|2026-11-03|general|",
      "officeSlug": "ca-california-attorney-general",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-controller|2026-06-02|primary|",
      "officeSlug": "ca-california-controller",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-controller|2026-11-03|general|",
      "officeSlug": "ca-california-controller",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-governor|2026-06-02|primary|",
      "officeSlug": "ca-california-governor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-governor|2026-11-03|general|",
      "officeSlug": "ca-california-governor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-insurance-commissioner|2026-06-02|primary|",
      "officeSlug": "ca-california-insurance-commissioner",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-insurance-commissioner|2026-11-03|general|",
      "officeSlug": "ca-california-insurance-commissioner",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-lieutenant-governor|2026-06-02|primary|",
      "officeSlug": "ca-california-lieutenant-governor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-lieutenant-governor|2026-11-03|general|",
      "officeSlug": "ca-california-lieutenant-governor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-member-state-board-of-equalization-district-1|2026-06-02|primary|",
      "officeSlug": "ca-california-member-state-board-of-equalization-district-1",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-member-state-board-of-equalization-district-1|2026-11-03|general|",
      "officeSlug": "ca-california-member-state-board-of-equalization-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-secretary-of-state|2026-06-02|primary|",
      "officeSlug": "ca-california-secretary-of-state",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-secretary-of-state|2026-11-03|general|",
      "officeSlug": "ca-california-secretary-of-state",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-state-senate-district-2|2028-03-07|primary|",
      "officeSlug": "ca-california-state-senate-district-2",
      "date": "2028-03-07",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-state-senate-district-2|2028-11-07|general|",
      "officeSlug": "ca-california-state-senate-district-2",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-superintendent-of-public-instruction|2026-06-02|primary|",
      "officeSlug": "ca-california-superintendent-of-public-instruction",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-superintendent-of-public-instruction|2026-11-03|general|",
      "officeSlug": "ca-california-superintendent-of-public-instruction",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-treasurer|2026-06-02|primary|",
      "officeSlug": "ca-california-treasurer",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-treasurer|2026-11-03|general|",
      "officeSlug": "ca-california-treasurer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-14|2026-06-02|primary|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-14",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-14|2026-11-03|general|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-14",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-14|2028-03-07|primary|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-14",
      "date": "2028-03-07",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-14|2028-11-07|general|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-14",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-1|2026-06-02|primary|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-1",
      "date": "2026-06-02",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-1|2026-11-03|general|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-1|2028-03-07|primary|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-1",
      "date": "2028-03-07",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-u-s-representative-congressional-district-1|2028-11-07|general|",
      "officeSlug": "ca-california-u-s-representative-congressional-district-1",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-u-s-senator-class-1|2030-11-05|general|",
      "officeSlug": "ca-california-u-s-senator-class-1",
      "date": "2030-11-05",
      "kind": "general",
      "party": null
    },
    {
      "key": "ca-california-u-s-senator-class-3|2028-03-07|primary|",
      "officeSlug": "ca-california-u-s-senator-class-3",
      "date": "2028-03-07",
      "kind": "primary",
      "party": null
    },
    {
      "key": "ca-california-u-s-senator-class-3|2028-11-07|general|",
      "officeSlug": "ca-california-u-s-senator-class-3",
      "date": "2028-11-07",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "ca-california-assembly-district-14|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-assembly-district-14|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-assembly-district-14|2028-03-07|primary|",
      "opensOn": "2027-11-15",
      "closesOn": "2027-12-10"
    },
    {
      "electionKey": "ca-california-assembly-district-14|2028-03-07|primary|",
      "opensOn": "2028-01-10",
      "closesOn": "2028-02-22"
    },
    {
      "electionKey": "ca-california-assembly-district-7|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-assembly-district-7|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-assembly-district-7|2028-03-07|primary|",
      "opensOn": "2027-11-15",
      "closesOn": "2027-12-10"
    },
    {
      "electionKey": "ca-california-assembly-district-7|2028-03-07|primary|",
      "opensOn": "2028-01-10",
      "closesOn": "2028-02-22"
    },
    {
      "electionKey": "ca-california-attorney-general|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-attorney-general|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-controller|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-controller|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-governor|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-governor|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-insurance-commissioner|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-insurance-commissioner|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-lieutenant-governor|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-lieutenant-governor|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-member-state-board-of-equalization-district-1|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-member-state-board-of-equalization-district-1|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-secretary-of-state|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-secretary-of-state|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-state-senate-district-2|2028-03-07|primary|",
      "opensOn": "2027-11-15",
      "closesOn": "2027-12-10"
    },
    {
      "electionKey": "ca-california-state-senate-district-2|2028-03-07|primary|",
      "opensOn": "2028-01-10",
      "closesOn": "2028-02-22"
    },
    {
      "electionKey": "ca-california-superintendent-of-public-instruction|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-superintendent-of-public-instruction|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-treasurer|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-treasurer|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-14|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-14|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-14|2028-03-07|primary|",
      "opensOn": "2027-11-15",
      "closesOn": "2027-12-10"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-14|2028-03-07|primary|",
      "opensOn": "2028-01-10",
      "closesOn": "2028-02-22"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-1|2026-06-02|primary|",
      "opensOn": "2026-02-09",
      "closesOn": "2026-03-06"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-1|2026-06-02|primary|",
      "opensOn": "2026-04-06",
      "closesOn": "2026-05-19"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-1|2028-03-07|primary|",
      "opensOn": "2027-11-15",
      "closesOn": "2027-12-10"
    },
    {
      "electionKey": "ca-california-u-s-representative-congressional-district-1|2028-03-07|primary|",
      "opensOn": "2028-01-10",
      "closesOn": "2028-02-22"
    },
    {
      "electionKey": "ca-california-u-s-senator-class-3|2028-03-07|primary|",
      "opensOn": "2027-11-15",
      "closesOn": "2027-12-10"
    },
    {
      "electionKey": "ca-california-u-s-senator-class-3|2028-03-07|primary|",
      "opensOn": "2028-01-10",
      "closesOn": "2028-02-22"
    }
  ],
  "officeholders": []
};
