// The District of Columbia's parse context for the dc-boe-general tests: rows copied unchanged from
// the DC stage outputs read on 2026-12-08 (offices from s04-expand and, for the Delegate and the
// ward Council seats, s02-known; elections from s04-expand; tracks from s05-deadlines; districts
// from s04-expand where it holds them). Only the rows the cases need are kept, with the 2026 general
// election's contests; today is the list fixture's date.
import type { ParseContext } from '../../../types.ts';

export const dcGeneralParseContext: ParseContext = {
  "state": "DC",
  "today": "2026-11-29",
  "checkedAt": "2026-11-29T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:124214",
      "kind": "city",
      "name": "Washington city",
      "parentKey": null
    },
    {
      "key": "state:DC",
      "kind": "state",
      "name": "District of Columbia",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "parent_fallback:census:124214:ward-1",
      "jurisdictionKey": "census:124214",
      "name": "Washington city Ward 1"
    },
    {
      "key": "parent_fallback:census:124214:ward-5",
      "jurisdictionKey": "census:124214",
      "name": "Washington city Ward 5"
    },
    {
      "key": "parent_fallback:census:124214:ward-6",
      "jurisdictionKey": "census:124214",
      "name": "Washington city Ward 6"
    },
    {
      "key": "tiger:cd:1198",
      "jurisdictionKey": "state:DC",
      "name": "Delegate District (at Large)"
    },
    {
      "key": "tiger:sldu:11001",
      "jurisdictionKey": "state:DC",
      "name": "Ward 1"
    },
    {
      "key": "tiger:sldu:11005",
      "jurisdictionKey": "state:DC",
      "name": "Ward 5"
    },
    {
      "key": "tiger:state:11",
      "jurisdictionKey": "state:DC",
      "name": "District of Columbia"
    }
  ],
  "offices": [
    {
      "slug": "dc-at-large-member-of-the-council-of-the-district-of-columbia",
      "title": "At-large Member of the Council of the District of Columbia",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:state:11",
      "officeTypeId": "state-senate",
      "seats": 4,
      "placeholder": false
    },
    {
      "slug": "dc-attorney-general-for-the-district-of-columbia",
      "title": "Attorney General for the District of Columbia",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:state:11",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-chairman-of-the-council-of-the-district-of-columbia",
      "title": "Chairman of the Council of the District of Columbia",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:state:11",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-district-of-columbia-state-board-of-education-at-large-member",
      "title": "State Board of Education, At-large Member",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:state:11",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-district-of-columbia-u-s-representative-delegate-district-at-large",
      "title": "U.S. Representative, Delegate District (at Large)",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:cd:1198",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-district-of-columbia-ward-1",
      "title": "Ward 1",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:sldu:11001",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-district-of-columbia-ward-5",
      "title": "Ward 5",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:sldu:11005",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-mayor-of-the-district-of-columbia",
      "title": "Mayor of the District of Columbia",
      "jurisdictionKey": "state:DC",
      "districtKey": "tiger:state:11",
      "officeTypeId": "mayor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-state-board-of-education-ward-1",
      "title": "State Board of Education, Ward 1",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:ward-1",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-state-board-of-education-ward-5",
      "title": "State Board of Education, Ward 5",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:ward-5",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "dc-washington-city-state-board-of-education-ward-6",
      "title": "State Board of Education, Ward 6",
      "jurisdictionKey": "census:124214",
      "districtKey": "parent_fallback:census:124214:ward-6",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "dc-at-large-member-of-the-council-of-the-district-of-columbia|2026-11-03|general|",
      "officeSlug": "dc-at-large-member-of-the-council-of-the-district-of-columbia",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-attorney-general-for-the-district-of-columbia|2026-11-03|general|",
      "officeSlug": "dc-attorney-general-for-the-district-of-columbia",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-chairman-of-the-council-of-the-district-of-columbia|2026-11-03|general|",
      "officeSlug": "dc-chairman-of-the-council-of-the-district-of-columbia",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-mayor-of-the-district-of-columbia|2026-11-03|general|",
      "officeSlug": "dc-mayor-of-the-district-of-columbia",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-state-board-of-education-ward-1|2026-11-03|general|",
      "officeSlug": "dc-washington-city-state-board-of-education-ward-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-state-board-of-education-ward-5|2026-11-03|general|",
      "officeSlug": "dc-washington-city-state-board-of-education-ward-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "dc-washington-city-state-board-of-education-ward-6|2026-11-03|general|",
      "officeSlug": "dc-washington-city-state-board-of-education-ward-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [
    {
      "electionKey": "dc-at-large-member-of-the-council-of-the-district-of-columbia|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-attorney-general-for-the-district-of-columbia|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-chairman-of-the-council-of-the-district-of-columbia|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-mayor-of-the-district-of-columbia|2026-11-03|general|",
      "opensOn": null,
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-state-board-of-education-ward-1|2026-11-03|general|",
      "opensOn": "2026-07-13",
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-state-board-of-education-ward-5|2026-11-03|general|",
      "opensOn": "2026-07-13",
      "closesOn": "2026-08-05"
    },
    {
      "electionKey": "dc-washington-city-state-board-of-education-ward-6|2026-11-03|general|",
      "opensOn": "2026-07-13",
      "closesOn": "2026-08-05"
    }
  ],
  "officeholders": []
};
