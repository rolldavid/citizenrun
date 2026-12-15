// The Kentucky rows the adapter and contest-map tests place filings against: jurisdictions, districts,
// offices and elections from the in-process expansion of data/templates/ky/ over the units the
// expansion test saves (pipeline/stages/pilots/__fixtures__/ky/, expanded as of 2026-01-15), with today
// the run date of the saved list. The state's stage 4 outputs did not exist yet when the fixture was made.
import type { ParseContext } from '../../../types.ts';

export const kySosStatewideParseContext: ParseContext = {
  "state": "KY",
  "today": "2026-12-09",
  "checkedAt": "2026-12-09T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "state:KY",
      "kind": "state",
      "name": "Kentucky",
      "parentKey": null
    }
  ],
  "districts": [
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
      "key": "tiger:state:21",
      "jurisdictionKey": "state:KY",
      "name": "Kentucky"
    }
  ],
  "offices": [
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
      "slug": "ky-commissioner-of-agriculture-of-kentucky",
      "title": "Commissioner of Agriculture of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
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
      "slug": "ky-lieutenant-governor-of-kentucky",
      "title": "Lieutenant Governor of Kentucky",
      "jurisdictionKey": "state:KY",
      "districtKey": "tiger:state:21",
      "officeTypeId": "statewide-executive-other",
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
    }
  ],
  "elections": [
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
      "key": "ky-lieutenant-governor-of-kentucky|2027-11-02|general|",
      "officeSlug": "ky-lieutenant-governor-of-kentucky",
      "date": "2027-11-02",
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
    }
  ],
  "tracks": [],
  "officeholders": []
};
