// The New Mexico rows the adapter and contest-map tests place filings against: jurisdictions and
// districts of the home's stage 1 and stage 2 outputs, and the offices and 2026 elections of New
// Mexico's merged template expanded over them with its registered rules module, for the state and
// five counties (Bernalillo, Catron, Los Alamos, Quay, San Juan); today the run date of the
// adapter's first copy.
import type { ParseContext } from '../../../types.ts';

export const nmParseContext: ParseContext = {
  "state": "NM",
  "today": "2026-12-09",
  "checkedAt": "2026-12-09T00:00:00.000Z",
  "jurisdictions": [
    {
      "key": "census:170363",
      "kind": "county",
      "name": "Catron County",
      "parentKey": null
    },
    {
      "key": "census:170369",
      "kind": "county",
      "name": "Los Alamos County",
      "parentKey": null
    },
    {
      "key": "census:170371",
      "kind": "county",
      "name": "Quay County",
      "parentKey": null
    },
    {
      "key": "census:208788",
      "kind": "county",
      "name": "Bernalillo County",
      "parentKey": null
    },
    {
      "key": "census:213102",
      "kind": "county",
      "name": "San Juan County",
      "parentKey": null
    },
    {
      "key": "state:NM",
      "kind": "state",
      "name": "New Mexico",
      "parentKey": null
    }
  ],
  "districts": [
    {
      "key": "county_union:NM:court-district-1",
      "jurisdictionKey": "state:NM",
      "name": "First Judicial District"
    },
    {
      "key": "county_union:NM:court-district-10",
      "jurisdictionKey": "state:NM",
      "name": "Tenth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-11",
      "jurisdictionKey": "state:NM",
      "name": "Eleventh Judicial District"
    },
    {
      "key": "county_union:NM:court-district-12",
      "jurisdictionKey": "state:NM",
      "name": "Twelfth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-13",
      "jurisdictionKey": "state:NM",
      "name": "Thirteenth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-4",
      "jurisdictionKey": "state:NM",
      "name": "Fourth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-5",
      "jurisdictionKey": "state:NM",
      "name": "Fifth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-6",
      "jurisdictionKey": "state:NM",
      "name": "Sixth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-7",
      "jurisdictionKey": "state:NM",
      "name": "Seventh Judicial District"
    },
    {
      "key": "county_union:NM:court-district-8",
      "jurisdictionKey": "state:NM",
      "name": "Eighth Judicial District"
    },
    {
      "key": "county_union:NM:court-district-9",
      "jurisdictionKey": "state:NM",
      "name": "Ninth Judicial District"
    },
    {
      "key": "parent_fallback:census:208788:district-1",
      "jurisdictionKey": "census:208788",
      "name": "Bernalillo County District 1"
    },
    {
      "key": "parent_fallback:census:208788:district-2",
      "jurisdictionKey": "census:208788",
      "name": "Bernalillo County District 2"
    },
    {
      "key": "parent_fallback:census:208788:district-3",
      "jurisdictionKey": "census:208788",
      "name": "Bernalillo County District 3"
    },
    {
      "key": "parent_fallback:census:208788:district-4",
      "jurisdictionKey": "census:208788",
      "name": "Bernalillo County District 4"
    },
    {
      "key": "parent_fallback:census:208788:district-5",
      "jurisdictionKey": "census:208788",
      "name": "Bernalillo County District 5"
    },
    {
      "key": "parent_fallback:census:213102:district-1",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County District 1"
    },
    {
      "key": "parent_fallback:census:213102:district-2",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County District 2"
    },
    {
      "key": "parent_fallback:census:213102:district-3",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County District 3"
    },
    {
      "key": "parent_fallback:census:213102:district-4",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County District 4"
    },
    {
      "key": "parent_fallback:census:213102:district-5",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County District 5"
    },
    {
      "key": "parent_fallback:census:213102:division-1",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County Division 1"
    },
    {
      "key": "parent_fallback:census:213102:division-2",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County Division 2"
    },
    {
      "key": "parent_fallback:census:213102:division-3",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County Division 3"
    },
    {
      "key": "parent_fallback:census:213102:division-4",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County Division 4"
    },
    {
      "key": "parent_fallback:census:213102:division-5",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County Division 5"
    },
    {
      "key": "parent_fallback:census:213102:division-6",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County Division 6"
    },
    {
      "key": "parent_fallback:state:NM:district-1",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 1"
    },
    {
      "key": "parent_fallback:state:NM:district-10",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 10"
    },
    {
      "key": "parent_fallback:state:NM:district-2",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 2"
    },
    {
      "key": "parent_fallback:state:NM:district-3",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 3"
    },
    {
      "key": "parent_fallback:state:NM:district-4",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 4"
    },
    {
      "key": "parent_fallback:state:NM:district-5",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 5"
    },
    {
      "key": "parent_fallback:state:NM:district-6",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 6"
    },
    {
      "key": "parent_fallback:state:NM:district-7",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 7"
    },
    {
      "key": "parent_fallback:state:NM:district-8",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 8"
    },
    {
      "key": "parent_fallback:state:NM:district-9",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico District 9"
    },
    {
      "key": "tiger:cd:3501",
      "jurisdictionKey": "state:NM",
      "name": "Congressional District 1"
    },
    {
      "key": "tiger:cd:3502",
      "jurisdictionKey": "state:NM",
      "name": "Congressional District 2"
    },
    {
      "key": "tiger:cd:3503",
      "jurisdictionKey": "state:NM",
      "name": "Congressional District 3"
    },
    {
      "key": "tiger:county:35001",
      "jurisdictionKey": "census:208788",
      "name": "Bernalillo County"
    },
    {
      "key": "tiger:county:35003",
      "jurisdictionKey": "census:170363",
      "name": "Catron County"
    },
    {
      "key": "tiger:county:35028",
      "jurisdictionKey": "census:170369",
      "name": "Los Alamos County"
    },
    {
      "key": "tiger:county:35037",
      "jurisdictionKey": "census:170371",
      "name": "Quay County"
    },
    {
      "key": "tiger:county:35045",
      "jurisdictionKey": "census:213102",
      "name": "San Juan County"
    },
    {
      "key": "tiger:sldl:35001",
      "jurisdictionKey": "state:NM",
      "name": "State House District 1"
    },
    {
      "key": "tiger:sldu:35033",
      "jurisdictionKey": "state:NM",
      "name": "State Senate District 33"
    },
    {
      "key": "tiger:state:35",
      "jurisdictionKey": "state:NM",
      "name": "New Mexico"
    }
  ],
  "offices": [
    {
      "slug": "nm-bernalillo-county-assessor",
      "title": "Bernalillo County Assessor",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-board-of-county-commissioners",
      "title": "Bernalillo County Board of County Commissioners",
      "jurisdictionKey": "census:208788",
      "districtKey": "parent_fallback:census:208788:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-board-of-county-commissioners-2",
      "title": "Bernalillo County Board of County Commissioners",
      "jurisdictionKey": "census:208788",
      "districtKey": "parent_fallback:census:208788:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-board-of-county-commissioners-3",
      "title": "Bernalillo County Board of County Commissioners",
      "jurisdictionKey": "census:208788",
      "districtKey": "parent_fallback:census:208788:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-board-of-county-commissioners-4",
      "title": "Bernalillo County Board of County Commissioners",
      "jurisdictionKey": "census:208788",
      "districtKey": "parent_fallback:census:208788:district-4",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-board-of-county-commissioners-5",
      "title": "Bernalillo County Board of County Commissioners",
      "jurisdictionKey": "census:208788",
      "districtKey": "parent_fallback:census:208788:district-5",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-clerk",
      "title": "Bernalillo County Clerk",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-judge-of-the-second-judicial-district-court",
      "title": "Judge of the Second Judicial District Court",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "trial-judge",
      "seats": 31,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-probate-judge",
      "title": "Bernalillo County Probate Judge",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-sheriff",
      "title": "Bernalillo County Sheriff",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-bernalillo-county-treasurer",
      "title": "Bernalillo County Treasurer",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-catron-county-assessor",
      "title": "Catron County Assessor",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-catron-county-board-of-county-commissioners",
      "title": "Catron County Board of County Commissioners",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nm-catron-county-clerk",
      "title": "Catron County Clerk",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-catron-county-magistrate-judge",
      "title": "Catron County Magistrate Judge",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-catron-county-probate-judge",
      "title": "Catron County Probate Judge",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-catron-county-sheriff",
      "title": "Catron County Sheriff",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-catron-county-treasurer",
      "title": "Catron County Treasurer",
      "jurisdictionKey": "census:170363",
      "districtKey": "tiger:county:35003",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-governor-of-new-mexico",
      "title": "Governor of New Mexico",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "governor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-judge-of-the-bernalillo-county-metropolitan-court",
      "title": "Judge of the Bernalillo County Metropolitan Court",
      "jurisdictionKey": "census:208788",
      "districtKey": "tiger:county:35001",
      "officeTypeId": "trial-judge",
      "seats": 19,
      "placeholder": false
    },
    {
      "slug": "nm-judge-of-the-new-mexico-court-of-appeals",
      "title": "Judge of the New Mexico Court of Appeals",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "state-appellate-judge",
      "seats": 10,
      "placeholder": false
    },
    {
      "slug": "nm-justice-of-the-new-mexico-supreme-court",
      "title": "Justice of the New Mexico Supreme Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "state-appellate-judge",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "nm-lieutenant-governor-of-new-mexico",
      "title": "Lieutenant Governor of New Mexico",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-los-alamos-county-assessor",
      "title": "Los Alamos County Assessor",
      "jurisdictionKey": "census:170369",
      "districtKey": "tiger:county:35028",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-los-alamos-county-clerk",
      "title": "Los Alamos County Clerk",
      "jurisdictionKey": "census:170369",
      "districtKey": "tiger:county:35028",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-los-alamos-county-council",
      "title": "Los Alamos County Council",
      "jurisdictionKey": "census:170369",
      "districtKey": "tiger:county:35028",
      "officeTypeId": "county-commission",
      "seats": 7,
      "placeholder": false
    },
    {
      "slug": "nm-los-alamos-county-magistrate-judge",
      "title": "Los Alamos County Magistrate Judge",
      "jurisdictionKey": "census:170369",
      "districtKey": "tiger:county:35028",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-los-alamos-county-probate-judge",
      "title": "Los Alamos County Probate Judge",
      "jurisdictionKey": "census:170369",
      "districtKey": "tiger:county:35028",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-los-alamos-county-sheriff",
      "title": "Los Alamos County Sheriff",
      "jurisdictionKey": "census:170369",
      "districtKey": "tiger:county:35028",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-attorney-general",
      "title": "New Mexico Attorney General",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "attorney-general",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-commissioner-of-public-lands",
      "title": "New Mexico Commissioner of Public Lands",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "oil-gas-land-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-eighth-judicial-district-court",
      "title": "Judge of the Eighth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-8",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court",
      "title": "Judge of the Eleventh Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-11",
      "officeTypeId": "trial-judge",
      "seats": 8,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-fifth-judicial-district-court",
      "title": "Judge of the Fifth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-5",
      "officeTypeId": "trial-judge",
      "seats": 12,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-first-judicial-district-court",
      "title": "Judge of the First Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-1",
      "officeTypeId": "trial-judge",
      "seats": 11,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-fourth-judicial-district-court",
      "title": "Judge of the Fourth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-4",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-ninth-judicial-district-court",
      "title": "Judge of the Ninth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-9",
      "officeTypeId": "trial-judge",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-seventh-judicial-district-court",
      "title": "Judge of the Seventh Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-7",
      "officeTypeId": "trial-judge",
      "seats": 3,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-sixth-judicial-district-court",
      "title": "Judge of the Sixth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-6",
      "officeTypeId": "trial-judge",
      "seats": 4,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-tenth-judicial-district-court",
      "title": "Judge of the Tenth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-10",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court",
      "title": "Judge of the Thirteenth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-13",
      "officeTypeId": "trial-judge",
      "seats": 9,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court",
      "title": "Judge of the Twelfth Judicial District Court",
      "jurisdictionKey": "state:NM",
      "districtKey": "county_union:NM:court-district-12",
      "officeTypeId": "trial-judge",
      "seats": 5,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-1",
      "title": "Public Education Commission, District 1",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-1",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-10",
      "title": "Public Education Commission, District 10",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-10",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-2",
      "title": "Public Education Commission, District 2",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-2",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-3",
      "title": "Public Education Commission, District 3",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-3",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-4",
      "title": "Public Education Commission, District 4",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-4",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-5",
      "title": "Public Education Commission, District 5",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-5",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-6",
      "title": "Public Education Commission, District 6",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-6",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-7",
      "title": "Public Education Commission, District 7",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-7",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-8",
      "title": "Public Education Commission, District 8",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-8",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-public-education-commission-district-9",
      "title": "Public Education Commission, District 9",
      "jurisdictionKey": "state:NM",
      "districtKey": "parent_fallback:state:NM:district-9",
      "officeTypeId": "state-education-board",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-secretary-of-state",
      "title": "New Mexico Secretary of State",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "secretary-of-state",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-state-auditor",
      "title": "New Mexico State Auditor",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "statewide-executive-other",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-state-house-district-1",
      "title": "State House District 1",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:sldl:35001",
      "officeTypeId": "state-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-state-senate-district-33",
      "title": "State Senate District 33",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:sldu:35033",
      "officeTypeId": "state-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-state-treasurer",
      "title": "New Mexico State Treasurer",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "state-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-u-s-representative-congressional-district-1",
      "title": "U.S. Representative, Congressional District 1",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:cd:3501",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-u-s-representative-congressional-district-2",
      "title": "U.S. Representative, Congressional District 2",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:cd:3502",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-u-s-representative-congressional-district-3",
      "title": "U.S. Representative, Congressional District 3",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:cd:3503",
      "officeTypeId": "us-house",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-u-s-senator-class-1",
      "title": "U.S. Senator, Class 1",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-new-mexico-u-s-senator-class-2",
      "title": "U.S. Senator, Class 2",
      "jurisdictionKey": "state:NM",
      "districtKey": "tiger:state:35",
      "officeTypeId": "us-senate",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-quay-county-assessor",
      "title": "Quay County Assessor",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-quay-county-board-of-county-commissioners",
      "title": "Quay County Board of County Commissioners",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": true
    },
    {
      "slug": "nm-quay-county-clerk",
      "title": "Quay County Clerk",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-quay-county-magistrate-judge",
      "title": "Quay County Magistrate Judge",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-quay-county-probate-judge",
      "title": "Quay County Probate Judge",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-quay-county-sheriff",
      "title": "Quay County Sheriff",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-quay-county-treasurer",
      "title": "Quay County Treasurer",
      "jurisdictionKey": "census:170371",
      "districtKey": "tiger:county:35037",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-assessor",
      "title": "San Juan County Assessor",
      "jurisdictionKey": "census:213102",
      "districtKey": "tiger:county:35045",
      "officeTypeId": "county-assessor",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-board-of-county-commissioners",
      "title": "San Juan County Board of County Commissioners",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:district-1",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-board-of-county-commissioners-2",
      "title": "San Juan County Board of County Commissioners",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:district-2",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-board-of-county-commissioners-3",
      "title": "San Juan County Board of County Commissioners",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:district-3",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-board-of-county-commissioners-4",
      "title": "San Juan County Board of County Commissioners",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:district-4",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-board-of-county-commissioners-5",
      "title": "San Juan County Board of County Commissioners",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:district-5",
      "officeTypeId": "county-commission",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-clerk",
      "title": "San Juan County Clerk",
      "jurisdictionKey": "census:213102",
      "districtKey": "tiger:county:35045",
      "officeTypeId": "county-clerk",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-magistrate-judge-division-1",
      "title": "San Juan County Magistrate Judge, Division 1",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:division-1",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-magistrate-judge-division-2",
      "title": "San Juan County Magistrate Judge, Division 2",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:division-2",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-magistrate-judge-division-3",
      "title": "San Juan County Magistrate Judge, Division 3",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:division-3",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-magistrate-judge-division-4",
      "title": "San Juan County Magistrate Judge, Division 4",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:division-4",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-magistrate-judge-division-5",
      "title": "San Juan County Magistrate Judge, Division 5",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:division-5",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-magistrate-judge-division-6",
      "title": "San Juan County Magistrate Judge, Division 6",
      "jurisdictionKey": "census:213102",
      "districtKey": "parent_fallback:census:213102:division-6",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-probate-judge",
      "title": "San Juan County Probate Judge",
      "jurisdictionKey": "census:213102",
      "districtKey": "tiger:county:35045",
      "officeTypeId": "trial-judge",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-sheriff",
      "title": "San Juan County Sheriff",
      "jurisdictionKey": "census:213102",
      "districtKey": "tiger:county:35045",
      "officeTypeId": "sheriff",
      "seats": 1,
      "placeholder": false
    },
    {
      "slug": "nm-san-juan-county-treasurer",
      "title": "San Juan County Treasurer",
      "jurisdictionKey": "census:213102",
      "districtKey": "tiger:county:35045",
      "officeTypeId": "county-treasurer",
      "seats": 1,
      "placeholder": false
    }
  ],
  "elections": [
    {
      "key": "nm-bernalillo-county-assessor|2026-06-02|primary|democratic",
      "officeSlug": "nm-bernalillo-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-bernalillo-county-assessor|2026-06-02|primary|republican",
      "officeSlug": "nm-bernalillo-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-bernalillo-county-assessor|2026-11-03|general|",
      "officeSlug": "nm-bernalillo-county-assessor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-bernalillo-county-judge-of-the-second-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-bernalillo-county-judge-of-the-second-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-bernalillo-county-judge-of-the-second-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-bernalillo-county-judge-of-the-second-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-bernalillo-county-judge-of-the-second-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-bernalillo-county-judge-of-the-second-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-bernalillo-county-judge-of-the-second-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-bernalillo-county-judge-of-the-second-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-bernalillo-county-probate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-bernalillo-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-bernalillo-county-probate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-bernalillo-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-bernalillo-county-probate-judge|2026-11-03|general|",
      "officeSlug": "nm-bernalillo-county-probate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-bernalillo-county-sheriff|2026-06-02|primary|democratic",
      "officeSlug": "nm-bernalillo-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-bernalillo-county-sheriff|2026-06-02|primary|republican",
      "officeSlug": "nm-bernalillo-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-bernalillo-county-sheriff|2026-11-03|general|",
      "officeSlug": "nm-bernalillo-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-catron-county-assessor|2026-06-02|primary|democratic",
      "officeSlug": "nm-catron-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-catron-county-assessor|2026-06-02|primary|republican",
      "officeSlug": "nm-catron-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-catron-county-assessor|2026-11-03|general|",
      "officeSlug": "nm-catron-county-assessor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-catron-county-board-of-county-commissioners|2026-06-02|primary|democratic",
      "officeSlug": "nm-catron-county-board-of-county-commissioners",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-catron-county-board-of-county-commissioners|2026-06-02|primary|republican",
      "officeSlug": "nm-catron-county-board-of-county-commissioners",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-catron-county-board-of-county-commissioners|2026-11-03|general|",
      "officeSlug": "nm-catron-county-board-of-county-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-catron-county-magistrate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-catron-county-magistrate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-catron-county-magistrate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-catron-county-magistrate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-catron-county-magistrate-judge|2026-11-03|general|",
      "officeSlug": "nm-catron-county-magistrate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-catron-county-probate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-catron-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-catron-county-probate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-catron-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-catron-county-probate-judge|2026-11-03|general|",
      "officeSlug": "nm-catron-county-probate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-catron-county-sheriff|2026-06-02|primary|democratic",
      "officeSlug": "nm-catron-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-catron-county-sheriff|2026-06-02|primary|republican",
      "officeSlug": "nm-catron-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-catron-county-sheriff|2026-11-03|general|",
      "officeSlug": "nm-catron-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-governor-of-new-mexico|2026-06-02|primary|democratic",
      "officeSlug": "nm-governor-of-new-mexico",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-governor-of-new-mexico|2026-06-02|primary|republican",
      "officeSlug": "nm-governor-of-new-mexico",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-governor-of-new-mexico|2026-11-03|general|",
      "officeSlug": "nm-governor-of-new-mexico",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-judge-of-the-bernalillo-county-metropolitan-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-judge-of-the-bernalillo-county-metropolitan-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-judge-of-the-bernalillo-county-metropolitan-court|2026-06-02|primary|republican",
      "officeSlug": "nm-judge-of-the-bernalillo-county-metropolitan-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-judge-of-the-bernalillo-county-metropolitan-court|2026-11-03|general|",
      "officeSlug": "nm-judge-of-the-bernalillo-county-metropolitan-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-judge-of-the-bernalillo-county-metropolitan-court|2026-11-03|retention|",
      "officeSlug": "nm-judge-of-the-bernalillo-county-metropolitan-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-judge-of-the-new-mexico-court-of-appeals|2026-06-02|primary|democratic",
      "officeSlug": "nm-judge-of-the-new-mexico-court-of-appeals",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-judge-of-the-new-mexico-court-of-appeals|2026-06-02|primary|republican",
      "officeSlug": "nm-judge-of-the-new-mexico-court-of-appeals",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-judge-of-the-new-mexico-court-of-appeals|2026-11-03|general|",
      "officeSlug": "nm-judge-of-the-new-mexico-court-of-appeals",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-judge-of-the-new-mexico-court-of-appeals|2026-11-03|retention|",
      "officeSlug": "nm-judge-of-the-new-mexico-court-of-appeals",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-justice-of-the-new-mexico-supreme-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-justice-of-the-new-mexico-supreme-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-justice-of-the-new-mexico-supreme-court|2026-06-02|primary|republican",
      "officeSlug": "nm-justice-of-the-new-mexico-supreme-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-justice-of-the-new-mexico-supreme-court|2026-11-03|general|",
      "officeSlug": "nm-justice-of-the-new-mexico-supreme-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-justice-of-the-new-mexico-supreme-court|2026-11-03|retention|",
      "officeSlug": "nm-justice-of-the-new-mexico-supreme-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-lieutenant-governor-of-new-mexico|2026-06-02|primary|democratic",
      "officeSlug": "nm-lieutenant-governor-of-new-mexico",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-lieutenant-governor-of-new-mexico|2026-06-02|primary|republican",
      "officeSlug": "nm-lieutenant-governor-of-new-mexico",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-lieutenant-governor-of-new-mexico|2026-11-03|general|",
      "officeSlug": "nm-lieutenant-governor-of-new-mexico",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-los-alamos-county-assessor|2026-06-02|primary|democratic",
      "officeSlug": "nm-los-alamos-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-los-alamos-county-assessor|2026-06-02|primary|republican",
      "officeSlug": "nm-los-alamos-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-los-alamos-county-assessor|2026-11-03|general|",
      "officeSlug": "nm-los-alamos-county-assessor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-los-alamos-county-council|2026-06-02|primary|democratic",
      "officeSlug": "nm-los-alamos-county-council",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-los-alamos-county-council|2026-06-02|primary|republican",
      "officeSlug": "nm-los-alamos-county-council",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-los-alamos-county-council|2026-11-03|general|",
      "officeSlug": "nm-los-alamos-county-council",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-los-alamos-county-magistrate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-los-alamos-county-magistrate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-los-alamos-county-magistrate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-los-alamos-county-magistrate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-los-alamos-county-magistrate-judge|2026-11-03|general|",
      "officeSlug": "nm-los-alamos-county-magistrate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-los-alamos-county-probate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-los-alamos-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-los-alamos-county-probate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-los-alamos-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-los-alamos-county-probate-judge|2026-11-03|general|",
      "officeSlug": "nm-los-alamos-county-probate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-los-alamos-county-sheriff|2026-06-02|primary|democratic",
      "officeSlug": "nm-los-alamos-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-los-alamos-county-sheriff|2026-06-02|primary|republican",
      "officeSlug": "nm-los-alamos-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-los-alamos-county-sheriff|2026-11-03|general|",
      "officeSlug": "nm-los-alamos-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-attorney-general|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-attorney-general",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-attorney-general|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-attorney-general",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-attorney-general|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-attorney-general",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-commissioner-of-public-lands|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-commissioner-of-public-lands",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-commissioner-of-public-lands|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-commissioner-of-public-lands",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-commissioner-of-public-lands|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-commissioner-of-public-lands",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-eighth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-eighth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-eighth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-eighth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-eighth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-eighth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-eighth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-eighth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-eleventh-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-fifth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-fifth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-fifth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-fifth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-fifth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-fifth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-fifth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-fifth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-first-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-first-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-first-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-first-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-first-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-first-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-first-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-first-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-fourth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-fourth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-fourth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-fourth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-fourth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-fourth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-fourth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-fourth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-ninth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-ninth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-ninth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-ninth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-ninth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-ninth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-ninth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-ninth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-seventh-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-seventh-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-seventh-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-seventh-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-seventh-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-seventh-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-seventh-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-seventh-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-sixth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-sixth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-sixth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-sixth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-sixth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-sixth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-sixth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-sixth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-tenth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-tenth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-tenth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-tenth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-tenth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-tenth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-tenth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-tenth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-thirteenth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court|2026-11-03|retention|",
      "officeSlug": "nm-new-mexico-judge-of-the-twelfth-judicial-district-court",
      "date": "2026-11-03",
      "kind": "retention",
      "party": null
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-2|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-public-education-commission-district-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-2|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-public-education-commission-district-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-2|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-public-education-commission-district-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-3|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-public-education-commission-district-3",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-3|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-public-education-commission-district-3",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-3|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-public-education-commission-district-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-5|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-public-education-commission-district-5",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-5|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-public-education-commission-district-5",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-5|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-public-education-commission-district-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-6|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-public-education-commission-district-6",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-6|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-public-education-commission-district-6",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-6|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-public-education-commission-district-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-7|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-public-education-commission-district-7",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-7|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-public-education-commission-district-7",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-public-education-commission-district-7|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-public-education-commission-district-7",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-secretary-of-state|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-secretary-of-state",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-secretary-of-state|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-secretary-of-state",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-secretary-of-state|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-secretary-of-state",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-state-auditor|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-state-auditor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-state-auditor|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-state-auditor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-state-auditor|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-state-auditor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-new-mexico-state-treasurer|2026-06-02|primary|democratic",
      "officeSlug": "nm-new-mexico-state-treasurer",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-new-mexico-state-treasurer|2026-06-02|primary|republican",
      "officeSlug": "nm-new-mexico-state-treasurer",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-new-mexico-state-treasurer|2026-11-03|general|",
      "officeSlug": "nm-new-mexico-state-treasurer",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-quay-county-assessor|2026-06-02|primary|democratic",
      "officeSlug": "nm-quay-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-quay-county-assessor|2026-06-02|primary|republican",
      "officeSlug": "nm-quay-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-quay-county-assessor|2026-11-03|general|",
      "officeSlug": "nm-quay-county-assessor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-quay-county-board-of-county-commissioners|2026-06-02|primary|democratic",
      "officeSlug": "nm-quay-county-board-of-county-commissioners",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-quay-county-board-of-county-commissioners|2026-06-02|primary|republican",
      "officeSlug": "nm-quay-county-board-of-county-commissioners",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-quay-county-board-of-county-commissioners|2026-11-03|general|",
      "officeSlug": "nm-quay-county-board-of-county-commissioners",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-quay-county-magistrate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-quay-county-magistrate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-quay-county-magistrate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-quay-county-magistrate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-quay-county-magistrate-judge|2026-11-03|general|",
      "officeSlug": "nm-quay-county-magistrate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-quay-county-probate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-quay-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-quay-county-probate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-quay-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-quay-county-probate-judge|2026-11-03|general|",
      "officeSlug": "nm-quay-county-probate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-quay-county-sheriff|2026-06-02|primary|democratic",
      "officeSlug": "nm-quay-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-quay-county-sheriff|2026-06-02|primary|republican",
      "officeSlug": "nm-quay-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-quay-county-sheriff|2026-11-03|general|",
      "officeSlug": "nm-quay-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-assessor|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-assessor|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-assessor",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-assessor|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-assessor",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-1|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-1",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-1|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-1",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-1|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-1",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-2|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-2|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-2",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-2|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-2",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-3|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-3",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-3|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-3",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-3|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-3",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-4|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-4",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-4|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-4",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-4|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-4",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-5|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-5",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-5|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-5",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-5|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-5",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-6|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-6",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-6|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-6",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-magistrate-judge-division-6|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-magistrate-judge-division-6",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-probate-judge|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-probate-judge|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-probate-judge",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-probate-judge|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-probate-judge",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    },
    {
      "key": "nm-san-juan-county-sheriff|2026-06-02|primary|democratic",
      "officeSlug": "nm-san-juan-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "democratic"
    },
    {
      "key": "nm-san-juan-county-sheriff|2026-06-02|primary|republican",
      "officeSlug": "nm-san-juan-county-sheriff",
      "date": "2026-06-02",
      "kind": "primary",
      "party": "republican"
    },
    {
      "key": "nm-san-juan-county-sheriff|2026-11-03|general|",
      "officeSlug": "nm-san-juan-county-sheriff",
      "date": "2026-11-03",
      "kind": "general",
      "party": null
    }
  ],
  "tracks": [],
  "officeholders": []
};
