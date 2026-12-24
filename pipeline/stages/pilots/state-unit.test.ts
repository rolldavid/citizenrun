// The five pilot state units, Illinois, California and Ohio, Nebraska, Minnesota, Maine, South
// Dakota, Mississippi, Utah and Tennessee, West Virginia, Indiana, Montana, Colorado, Pennsylvania,
// the District of Columbia and Hawaii, New Mexico, Maryland, Massachusetts, Idaho, Missouri and New
// York, Georgia, Iowa, Nevada, Arizona, South Carolina and New Jersey, Oregon, Alabama, Arkansas,
// Kentucky and Wisconsin, Oklahoma, Michigan, North Dakota, Florida, Kansas and Alaska, and
// Vermont, Wyoming, Connecticut, Delaware, New Hampshire and Rhode Island
// (PIPE-state-unit items 1, 2, 3, 6 and 7): each
// state's template, registered rules module, fixtures, time-zone entry and legislator mapping, read
// from the committed files and the rules package's public entry. PILOT_EXPECT is written by hand
// from the states' unit records, never computed by the code under test.
import { access, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { rulesFor } from '@citizenrun/rules';
import { US_ZONE_NAMES } from '@citizenrun/shared';
import type { Citation, ContestOut, OfficeRef, StateRules, TrackOut } from '@citizenrun/rules';
import { beforeAll, describe, expect, it } from 'vitest';
import { loadTimezones } from '../../lib/data-files.ts';
import { parseYaml } from '../../lib/yaml.ts';
import { mapperFor } from '../../sources/openstates-districts/index.ts';
import { defaultTemplatesDir, listTemplateFiles, readTemplateFile } from '../../templates/load.ts';
import { StateTemplateSchema } from '../../templates/schema.ts';
import type { StateTemplate } from '../../templates/schema.ts';
import { templateOfficeEntries } from '../../templates/validate.ts';
import { checkTemplates } from '../s03-templates.ts';
import type { TemplateCheckLine } from '../s03-templates.ts';
import { toRulesOfficeRef } from '../shared/office-ref.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { loadReferenceIds } from '../shared/reference.ts';
import { repoRoot } from '../shared/repo.ts';
import { rulesFixtureInfo } from '../shared/rules-fixtures.ts';

type Chamber = {
  readonly officeType: 'state-senate' | 'state-house';
  readonly highest: number;
  /** For a chamber whose labels are lettered (D-313): labels and the GEOIDs they map to. */
  readonly labels?: readonly (readonly [string, string])[];
};

type PilotExpect = {
  readonly name: string;
  readonly fips: string;
  /** The listing kinds the state's inventory found. */
  readonly unitKinds: readonly (
    'county' | 'city' | 'township' | 'school_district' | 'special_district'
  )[];
  /** Special districts are outside this state's present scope (D-383, P8-71): no block is written. */
  readonly specialDistrictsDeferred: boolean;
  readonly statewideOfficeTypes: readonly string[];
  /** The inventory's FUNCTION_NAME values for fire, water, hospital and soil-and-water districts. */
  readonly specialDistrictFunctions: readonly string[];
  readonly partySelection: 'primary_ballot' | 'caucus' | 'party_meeting' | 'none';
  readonly countyPay: 'statute' | 'local' | 'mixed';
  /** Whether any office entry names `pay: { rule: county_pay }` (D-902: a mixed state may cite none). */
  readonly countyPayRuleEntries: boolean;
  readonly chambers: readonly Chamber[];
  readonly pensionBoard: boolean;
  /**
   * Schedules or template keys whose general election no statute gives a fixed certification day,
   * each with its reason in the state's entry: the case asserts they have none and every other
   * statewide and federal general has one.
   */
  readonly certificationNotFixed?: readonly string[];
  /**
   * A county whose GEOID the county pay rule reads, for a state whose statute sets pay by a county
   * class the rule looks up by county (a rule with no county answers no pay).
   */
  readonly countyPayCounty?: string;
};

const FIRE = '24 - LOCAL FIRE PROTECTION';
const FIRE_AND_WATER = '96 - FIRE PROTECTION AND WATER SUPPLY';
const WATER = '91 - WATER SUPPLY UTILITY';
const HOSPITAL = '40 - HOSPITALS';
const SOIL = '88 - SOIL AND WATER CONSERVATION';

const PILOT_EXPECT: Readonly<
  Record<
    | 'NC'
    | 'WA'
    | 'TX'
    | 'LA'
    | 'VA'
    | 'IL'
    | 'CA'
    | 'OH'
    | 'NE'
    | 'MN'
    | 'ME'
    | 'SD'
    | 'MS'
    | 'UT'
    | 'TN'
    | 'WV'
    | 'IN'
    | 'MT'
    | 'CO'
    | 'PA'
    | 'DC'
    | 'HI'
    | 'NM'
    | 'MD'
    | 'MA'
    | 'ID'
    | 'MO'
    | 'NY'
    | 'GA'
    | 'IA'
    | 'NV'
    | 'AZ'
    | 'SC'
    | 'NJ'
    | 'OR'
    | 'AL'
    | 'AR'
    | 'KY'
    | 'WI'
    | 'OK'
    | 'MI'
    | 'ND'
    | 'FL'
    | 'KS'
    | 'AK'
    | 'VT'
    | 'WY'
    | 'CT'
    | 'DE'
    | 'NH'
    | 'RI',
    PilotExpect
  >
> = {
  NC: {
    name: 'North Carolina',
    fips: '37',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'insurance-commissioner',
      'labor-commissioner',
      'secretary-of-state',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [WATER, SOIL, HOSPITAL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 50 },
      { officeType: 'state-house', highest: 120 },
    ],
    pensionBoard: false,
  },
  WA: {
    name: 'Washington',
    fips: '53',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 49 },
      { officeType: 'state-house', highest: 49 },
    ],
    pensionBoard: false,
  },
  TX: {
    name: 'Texas',
    fips: '48',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    // From the family records (D-950): the special-district blocks, the State Board of Education,
    // the appellate courts, the district attorneys on their county unions and the Employees
    // Retirement System's elected trustees.
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'oil-gas-land-commission',
      'pension-board',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    // Fire and hospital districts have no block: the listing does not tell an elected board from
    // an appointed one (Health & Safety Code §§ 775.034, 775.0345; chs. 281 to 286).
    specialDistrictFunctions: [WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 31 },
      { officeType: 'state-house', highest: 150 },
    ],
    pensionBoard: true,
  },
  LA: {
    name: 'Louisiana',
    fips: '22',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'insurance-commissioner',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, HOSPITAL, SOIL, WATER],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 39 },
      { officeType: 'state-house', highest: 105 },
    ],
    pensionBoard: false,
  },
  VA: {
    name: 'Virginia',
    fips: '51',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: ['attorney-general', 'governor', 'statewide-executive-other'],
    specialDistrictFunctions: [SOIL, WATER, HOSPITAL],
    partySelection: 'party_meeting',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 40 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: false,
  },
  IL: {
    name: 'Illinois',
    fips: '17',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'school-board',
      'school-superintendent',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    // Fire protection and water districts choose their boards' form (rule 3): no block.
    specialDistrictFunctions: [HOSPITAL, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    // 55 ILCS 5/4-2001's amounts are floors the Compensation Review Board may raise, and no
    // official source states the Board's figures, so no entry cites the rule.
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 59 },
      { officeType: 'state-house', highest: 118 },
    ],
    pensionBoard: true,
  },
  CA: {
    name: 'California',
    fips: '06',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'insurance-commissioner',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    // Resource conservation districts choose an elected or appointed board: no block.
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 40 },
      { officeType: 'state-house', highest: 80 },
    ],
    pensionBoard: true,
  },
  OH: {
    name: 'Ohio',
    fips: '39',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 33 },
      { officeType: 'state-house', highest: 99 },
    ],
    pensionBoard: true,
  },
  NE: {
    name: 'Nebraska',
    fips: '31',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'university-regent',
      'utility-commission',
    ],
    // One chamber: the unicameral Legislature's members are state senators.
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [{ officeType: 'state-senate', highest: 49 }],
    pensionBoard: false,
    // The general election votes for the executive officers and the public service commissioners
    // are canvassed by the Legislature at its next regular session (Neb. Rev. Stat. 32-1039), on no
    // day a statute fixes.
    certificationNotFixed: [
      'ne_state_executive',
      'ne_running_mate',
      'ne_public_service_commission',
    ],
  },
  MN: {
    name: 'Minnesota',
    fips: '27',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL],
    partySelection: 'caucus',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 67 },
      {
        officeType: 'state-house',
        highest: 67,
        labels: [
          ['1A', '2701A'],
          ['1B', '2701B'],
          ['67B', '2767B'],
        ],
      },
    ],
    pensionBoard: true,
    // The 2nd (Ramsey) and 4th (Hennepin) judicial districts are one county each: their county
    // canvassing board meets "between the third and eighth days" after the election (Minn. Stat.
    // 204C.33, subd. 1), a window, not a day.
    certificationNotFixed: ['district-court-judge-2', 'district-court-judge-4'],
  },
  ME: {
    name: 'Maine',
    fips: '23',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: ['governor'],
    specialDistrictFunctions: [SOIL],
    partySelection: 'caucus',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 35 },
      { officeType: 'state-house', highest: 151 },
    ],
    pensionBoard: false,
  },
  SD: {
    name: 'South Dakota',
    fips: '46',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'oil-gas-land-commission',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 35 },
      {
        officeType: 'state-house',
        highest: 35,
        labels: [
          ['1', '46001'],
          ['26A', '4626A'],
          ['26B', '4626B'],
          ['28A', '4628A'],
          ['28B', '4628B'],
          ['35', '46035'],
        ],
      },
    ],
    pensionBoard: true,
    // The Board of State Canvassers opens the returns "Within seven days after the day of election"
    // and may adjourn up to ten days for late returns (SDCL 12-20-47): no fixed day.
    certificationNotFixed: [
      'sd_gubernatorial',
      'sd_running_mate',
      'sd_convention',
      'sd_primary_general',
      'sd_court_supreme_retention',
    ],
  },
  MS: {
    name: 'Mississippi',
    fips: '28',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'insurance-commissioner',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 52 },
      { officeType: 'state-house', highest: 122 },
    ],
    pensionBoard: true,
    // The state offices are excluded from the Secretary of State's declaration (Miss. Code Ann.
    // 23-15-605), and 23-15-603 gives the counties ten days to send their returns with no day for a
    // declaration of a state office.
    certificationNotFixed: ['ms_state'],
  },
  UT: {
    name: 'Utah',
    fips: '49',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 29 },
      { officeType: 'state-house', highest: 75 },
    ],
    pensionBoard: false,
    // A State Board of Education district is canvassed by its county or, when it spans counties, by
    // the state board of canvassers (Utah Code 20A-4-301, 20A-4-306); the office reference does not
    // say which, so no day is given.
    certificationNotFixed: ['ut_school_state_board'],
  },
  TN: {
    name: 'Tennessee',
    fips: '47',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'county-row-other',
      'district-attorney',
      'governor',
      'state-appellate-judge',
    ],
    specialDistrictFunctions: [SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 33 },
      { officeType: 'state-house', highest: 99 },
    ],
    pensionBoard: false,
    // The Governor's returns are opened before the General Assembly (Tenn. Const. art. III, sec. 2),
    // and the Governor, Secretary of State and Attorney General declare the legislative, federal and
    // district attorney general offices "as soon as the returns are received" (Tenn. Code Ann.
    // 2-8-110), with no day or deadline.
    certificationNotFixed: ['tn_state_federal', 'tn_county_partisan'],
  },
  WV: {
    name: 'West Virginia',
    fips: '54',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 17 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: false,
    // The board of canvassers begins its canvass on the fifth day after the election (W. Va. Code
    // 3-6-9); no section fixes the day the result is certified.
    certificationNotFixed: [
      'wv_state_officers',
      'wv_court_supreme',
      'wv_court_appeals',
      'wv_general',
    ],
  },
  IN: {
    name: 'Indiana',
    fips: '18',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 50 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: false,
    // No section fixes the day the state's results are final.
    certificationNotFixed: ['in_primary', 'in_convention', 'in_court_small_claims'],
  },
  MT: {
    name: 'Montana',
    fips: '30',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 50 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: false,
    // The state canvass is held within 27 days after the election or sooner (MCA 13-15-502), with
    // no fixed day.
    certificationNotFixed: [
      'mt_executive',
      'mt_psc',
      'mt_school_partisan',
      'mt_court_supreme',
      'mt_court_district',
      'mt_federal',
    ],
  },
  CO: {
    name: 'Colorado',
    fips: '08',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'university-regent',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL],
    partySelection: 'caucus',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 35 },
      { officeType: 'state-house', highest: 65 },
    ],
    pensionBoard: true,
    // C.R.S. 1-10-105(1) fixes no day for the state canvass.
    certificationNotFixed: [
      'co_state_executive',
      'co_school_statewide_board',
      'co_court_retention',
      'co_federal',
    ],
  },
  PA: {
    name: 'Pennsylvania',
    fips: '42',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [WATER, HOSPITAL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 50 },
      { officeType: 'state-house', highest: 203 },
    ],
    pensionBoard: true,
    // The Secretary tabulates and canvasses "forthwith" (Election Code section 1409), with no
    // fixed day.
    certificationNotFixed: ['pa_primary_general', 'pa_court_judicial'],
  },
  // The District has no county government and no state legislature: the Council is its one
  // chamber, written as `state-senate` (08 section 5.6 rule 11), elected one member a ward.
  DC: {
    name: 'District of Columbia',
    fips: '11',
    unitKinds: ['city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'mayor',
      'pension-board',
      'state-education-board',
      'state-senate',
    ],
    specialDistrictFunctions: [],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      {
        officeType: 'state-senate',
        highest: 8,
        labels: [
          ['Ward 1', '11001'],
          ['Ward 8', '11008'],
        ],
      },
    ],
    pensionBoard: true,
    // D.C. Code 1-1001.05(a)(11) ties certification to the federal absentee voting act, with no
    // computable day.
    certificationNotFixed: [
      'dc_council_chair',
      'dc_council_at_large',
      'dc_mayor',
      'dc_attorney_general',
      'dc_school_sboe',
      'dc_delegate',
    ],
  },
  HI: {
    name: 'Hawaii',
    fips: '15',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: ['governor', 'pension-board', 'statewide-executive-other'],
    specialDistrictFunctions: [SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 25 },
      { officeType: 'state-house', highest: 51 },
    ],
    pensionBoard: true,
    // The result is certified "after the expiration of the time for bringing an election contest"
    // (HRS 11-155), with no fixed day.
    certificationNotFixed: ['hi_primary_general', 'hi_oha'],
  },
  NM: {
    name: 'New Mexico',
    fips: '35',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'oil-gas-land-commission',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [WATER, HOSPITAL, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 42 },
      { officeType: 'state-house', highest: 70 },
    ],
    pensionBoard: true,
    // The state canvassing board's sections were not read for a day of the Public Education
    // Commission's general.
    certificationNotFixed: ['nm_school_pec'],
  },
  MD: {
    name: 'Maryland',
    fips: '24',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
    ],
    specialDistrictFunctions: [SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 47 },
      {
        officeType: 'state-house',
        highest: 47,
        // The House of Delegates elects from whole and lettered sub-districts (D-313).
        labels: [
          ['1A', '2401A'],
          ['10', '24010'],
          ['12A', '2412A'],
          ['27C', '2427C'],
        ],
      },
    ],
    pensionBoard: true,
    // The Board of State Canvassers convenes "within 30 days after each election" (Md. Code, Elec.
    // Law 11-503(a)), with no fixed day.
    certificationNotFixed: ['md_gubernatorial', 'md_federal'],
  },
  MA: {
    name: 'Massachusetts',
    fips: '25',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'county-row-other',
      'district-attorney',
      'governor',
      'pension-board',
      'secretary-of-state',
      'sheriff',
      'state-treasurer',
      'statewide-executive-other',
    ],
    specialDistrictFunctions: [SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    // Both chambers' districts are named, not numbered (D-313).
    chambers: [
      {
        officeType: 'state-senate',
        highest: 40,
        labels: [
          ['Berkshire, Hampden, Franklin and Hampshire', '25D01'],
          ['Hampden', '25D03'],
        ],
      },
      {
        officeType: 'state-house',
        highest: 160,
        labels: [
          ['1st Barnstable', '25001'],
          ['19th Worcester', '25160'],
        ],
      },
    ],
    pensionBoard: true,
    // No canvass section read gives the state election's certification a computable day.
    certificationNotFixed: ['ma_state_election', 'ma_county_state'],
  },
  ID: {
    name: 'Idaho',
    fips: '16',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 35 },
      {
        officeType: 'state-house',
        highest: 35,
        // A House label carries the seat letter, which is the position, not the district.
        labels: [
          ['1A', '16001'],
          ['16B', '16016'],
          ['35B', '16035'],
        ],
      },
    ],
    pensionBoard: false,
    // The state board of canvassers meets within 21 days after the general election (Idaho Code
    // 34-1211), with no fixed day.
    certificationNotFixed: [
      'id_executive',
      'id_school_partisan',
      'id_court_appellate',
      'id_court_district',
      'id_federal',
    ],
  },
  MO: {
    name: 'Missouri',
    fips: '29',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [WATER, HOSPITAL, SOIL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 34 },
      { officeType: 'state-house', highest: 163 },
    ],
    pensionBoard: true,
  },
  NY: {
    name: 'New York',
    fips: '36',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 63 },
      { officeType: 'state-house', highest: 150 },
    ],
    pensionBoard: true,
    // No section read gives the State Board's certification a computable day.
    certificationNotFixed: ['ny_primary_general', 'ny_court_general'],
  },
  GA: {
    name: 'Georgia',
    fips: '13',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'insurance-commissioner',
      'labor-commissioner',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 56 },
      { officeType: 'state-house', highest: 180 },
    ],
    pensionBoard: false,
    // The certification sections were not read on an official page for the courts' nonpartisan
    // elections (O.C.G.A. 21-2-493, 21-2-499), nor any canvass section for the State School
    // Superintendent's schedule: no computable day.
    certificationNotFixed: ['ga_court_nonpartisan', 'ga_school_superintendent'],
  },
  IA: {
    name: 'Iowa',
    fips: '19',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL],
    partySelection: 'caucus',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 50 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: true,
    // The state board of canvassers canvasses the judicial returns on a day the Code leaves open
    // within twenty-seven days (Iowa Code 46.24, 50.38).
    certificationNotFixed: ['ia_court_retention'],
  },
  NV: {
    name: 'Nevada',
    fips: '32',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'university-regent',
    ],
    specialDistrictFunctions: [WATER, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 21 },
      { officeType: 'state-house', highest: 42 },
    ],
    pensionBoard: false,
  },
  AZ: {
    name: 'Arizona',
    fips: '04',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL],
    partySelection: 'primary_ballot',
    countyPay: 'statute',
    countyPayRuleEntries: true,
    // Each House district elects two members to its one office (seats 2).
    chambers: [
      { officeType: 'state-senate', highest: 30 },
      { officeType: 'state-house', highest: 30 },
    ],
    pensionBoard: false,
    // A.R.S. 15-426(B) sets a latest day for the canvass of the school offices (within thirty days).
    certificationNotFixed: ['az_school_partisan'],
    // A.R.S. 11-419 and 12-281 pay by the county's population class, and the rule leaves out a county
    // whose class it has not read (Pinal), so it needs the county: Maricopa.
    countyPayCounty: '04013',
  },
  SC: {
    name: 'South Carolina',
    fips: '45',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'secretary-of-state',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
    ],
    specialDistrictFunctions: [WATER, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 46 },
      { officeType: 'state-house', highest: 124 },
    ],
    pensionBoard: false,
    // S.C. Code 7-17-10 and 7-17-510 set the canvassers' meetings and a transmittal deadline, not
    // one day for the solicitors; no canvass section was read for the State Superintendent.
    certificationNotFixed: ['sc_county_partisan', 'sc_school_partisan'],
  },
  NJ: {
    name: 'New Jersey',
    fips: '34',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: ['governor', 'pension-board', 'statewide-executive-other'],
    specialDistrictFunctions: [FIRE, WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    // Each Assembly district elects two members to its one office (seats 2).
    chambers: [
      { officeType: 'state-senate', highest: 40 },
      { officeType: 'state-house', highest: 40 },
    ],
    pensionBoard: true,
    // N.J.S.A. 19:21-1 sets the Board of State Canvassers' last day to meet, not a day the results
    // are final.
    certificationNotFixed: ['nj_federal'],
  },
  OR: {
    name: 'Oregon',
    fips: '41',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'labor-commissioner',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 30 },
      { officeType: 'state-house', highest: 60 },
    ],
    pensionBoard: false,
    // ORS 254.555(1) leaves out the Governor after the general election, whose returns the
    // Legislative Assembly opens (Or. Const. art. V, § 4), and no section read fixes the judges' day.
    certificationNotFixed: ['or_governor', 'or_court_judicial'],
  },
  AL: {
    name: 'Alabama',
    fips: '01',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 35 },
      { officeType: 'state-house', highest: 105 },
    ],
    pensionBoard: true,
    // A circuit office's and a State Board member's result is the state's to declare, by a section
    // not read (Ala. Code § 17-12-15 covers the county canvassing board only).
    certificationNotFixed: ['al_county_partisan', 'al_school_partisan'],
  },
  AR: {
    name: 'Arkansas',
    fips: '05',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'oil-gas-land-commission',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL, FIRE_AND_WATER],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 35 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: true,
    // The texts read give no computable day for the state canvass of the statewide, federal,
    // prosecuting attorney and judicial offices.
    certificationNotFixed: ['ar_preferential_primary', 'ar_county_prosecutor', 'ar_court_judicial'],
  },
  KY: {
    name: 'Kentucky',
    fips: '21',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL, FIRE_AND_WATER],
    partySelection: 'party_meeting',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 38 },
      { officeType: 'state-house', highest: 100 },
    ],
    pensionBoard: true,
  },
  WI: {
    name: 'Wisconsin',
    fips: '55',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 33 },
      { officeType: 'state-house', highest: 99 },
    ],
    pensionBoard: true,
  },
  OK: {
    name: 'Oklahoma',
    fips: '40',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'district-attorney',
      'governor',
      'insurance-commissioner',
      'labor-commissioner',
      'pension-board',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, FIRE_AND_WATER, WATER, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 48 },
      { officeType: 'state-house', highest: 101 },
    ],
    pensionBoard: true,
    // No canvass section for the district attorneys' or the district judges' elections has been
    // read, so the module computes no certification day for them (D-322).
    certificationNotFixed: ['ok_county_partisan', 'ok_court_district'],
  },
  MI: {
    name: 'Michigan',
    fips: '26',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'statewide-executive-other',
      'trial-judge',
      'university-regent',
    ],
    specialDistrictFunctions: [HOSPITAL, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 38 },
      { officeType: 'state-house', highest: 110 },
    ],
    pensionBoard: true,
  },
  ND: {
    name: 'North Dakota',
    fips: '38',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'insurance-commissioner',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
      'utility-commission',
    ],
    specialDistrictFunctions: [FIRE, WATER, HOSPITAL, SOIL],
    partySelection: 'caucus',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 47 },
      // District 4's two House members are elected from sub-districts 4A and 4B (D-313).
      {
        officeType: 'state-house',
        highest: 47,
        labels: [
          ['1', '38001'],
          ['4A', '3804A'],
          ['4B', '3804B'],
          ['9', '38009'],
          ['47', '38047'],
        ],
      },
    ],
    pensionBoard: true,
  },
  FL: {
    name: 'Florida',
    fips: '12',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'county-row-other',
      'district-attorney',
      'governor',
      'state-appellate-judge',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    chambers: [
      { officeType: 'state-senate', highest: 40 },
      { officeType: 'state-house', highest: 120 },
    ],
    pensionBoard: false,
    // The state attorneys' and public defenders' results and those of a one-county circuit and of
    // Duval's county court are certified by the county canvassing board, on no day a section read
    // gives (D-322).
    certificationNotFixed: [
      'fl_county_state_attorney',
      'circuit-judge-circuit-11',
      'circuit-judge-circuit-13',
      'circuit-judge-circuit-15',
      'circuit-judge-circuit-16',
      'circuit-judge-circuit-17',
      'county-court-judge-duval',
    ],
  },
  KS: {
    name: 'Kansas',
    fips: '20',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'insurance-commissioner',
      'pension-board',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, FIRE_AND_WATER, WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 40 },
      { officeType: 'state-house', highest: 125 },
    ],
    pensionBoard: true,
  },
  AK: {
    name: 'Alaska',
    fips: '02',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: ['governor', 'state-appellate-judge', 'statewide-executive-other'],
    specialDistrictFunctions: [],
    partySelection: 'none',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      // The Senate's twenty districts are lettered A to T (D-313).
      {
        officeType: 'state-senate',
        highest: 20,
        labels: [
          ['A', '0200A'],
          ['M', '0200M'],
          ['T', '0200T'],
        ],
      },
      { officeType: 'state-house', highest: 40 },
    ],
    pensionBoard: false,
    // The state ballot counting review ends on no day the code fixes (AS 15.15.440, 15.15.450).
    certificationNotFixed: ['ak_gubernatorial', 'ak_federal'],
  },
  VT: {
    name: 'Vermont',
    fips: '50',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-treasurer',
      'statewide-executive-other',
    ],
    specialDistrictFunctions: [FIRE, FIRE_AND_WATER, WATER, SOIL],
    partySelection: 'caucus',
    countyPay: 'mixed',
    countyPayRuleEntries: true,
    // Both chambers' districts are named, not numbered (D-313).
    chambers: [
      {
        officeType: 'state-senate',
        highest: 16,
        labels: [
          ['Addison', '50ADD'],
          ['Chittenden Central', '50CHC'],
          ['Windsor', '50WSR'],
        ],
      },
      {
        officeType: 'state-house',
        highest: 109,
        labels: [
          ['Addison-1', '50A-1'],
          ['Windsor-Windham', '50Y-W'],
          ['Windsor-Orange-2', '50YO2'],
        ],
      },
    ],
    pensionBoard: true,
  },
  WY: {
    name: 'Wyoming',
    fips: '56',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'governor',
      'secretary-of-state',
      'state-appellate-judge',
      'state-education-board',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    specialDistrictFunctions: [FIRE, HOSPITAL, WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 31 },
      { officeType: 'state-house', highest: 62 },
    ],
    pensionBoard: false,
    // The state canvassing board meets on a day the Secretary of State sets (W.S. 22-16-118).
    certificationNotFixed: [
      'wy_statewide',
      'wy_school_superintendent',
      'wy_court_retention',
      'wy_primary_general',
    ],
  },
  CT: {
    name: 'Connecticut',
    fips: '09',
    // No county government: the planning regions are TIGER's county-equivalents only.
    unitKinds: ['city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-treasurer',
      'statewide-executive-other',
      'trial-judge',
    ],
    // Fire and water districts keep their own special acts, so each takes the placeholder office.
    specialDistrictFunctions: [],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 36 },
      { officeType: 'state-house', highest: 151 },
    ],
    pensionBoard: true,
    // The officers' votes are declared "before December fifteenth" (Conn. Const. art. IV, § 4); no
    // section read gives the other offices a computable day.
    certificationNotFixed: ['ct_statewide', 'ct_pension_board', 'ct_court_probate', 'ct_state'],
  },
  DE: {
    name: 'Delaware',
    fips: '10',
    unitKinds: ['county', 'city', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'insurance-commissioner',
      'state-treasurer',
      'statewide-executive-other',
    ],
    // The listing has no Delaware fire, water, hospital or soil-and-water district unit.
    specialDistrictFunctions: [],
    partySelection: 'party_meeting',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 21 },
      { officeType: 'state-house', highest: 41 },
    ],
    pensionBoard: false,
    // The board of canvass certifies once it has tabulated every district (15 Del. C. § 5701(a)).
    certificationNotFixed: ['de_statewide', 'de_state_officers', 'de_primary_general'],
  },
  NH: {
    name: 'New Hampshire',
    fips: '33',
    unitKinds: ['county', 'city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: ['governor'],
    specialDistrictFunctions: [FIRE, FIRE_AND_WATER, WATER, SOIL],
    partySelection: 'party_meeting',
    countyPay: 'mixed',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 24 },
      // The House's base districts are named by county and number (D-313).
      {
        officeType: 'state-house',
        highest: 164,
        labels: [
          ['Belknap 1', '33001'],
          ['Belknap 4', '33004'],
          ['Sullivan 6', '33906'],
        ],
      },
    ],
    pensionBoard: false,
    // RSA 659 declares the result when every return is in and RSA 660 allows recounts on
    // application; neither gives a computable day.
    certificationNotFixed: ['nh_state'],
  },
  RI: {
    name: 'Rhode Island',
    fips: '44',
    // No county government.
    unitKinds: ['city', 'township', 'school_district', 'special_district'],
    specialDistrictsDeferred: false,
    statewideOfficeTypes: [
      'attorney-general',
      'governor',
      'pension-board',
      'secretary-of-state',
      'state-treasurer',
      'statewide-executive-other',
    ],
    // Fire districts keep their own acts, so each takes the placeholder office.
    specialDistrictFunctions: [WATER, SOIL],
    partySelection: 'primary_ballot',
    countyPay: 'local',
    countyPayRuleEntries: false,
    chambers: [
      { officeType: 'state-senate', highest: 38 },
      { officeType: 'state-house', highest: 75 },
    ],
    pensionBoard: true,
    // The state board certifies "immediately" once the count is done (R.I. Gen. Laws §§ 17-22-5,
    // 17-22-6), after the recount period (§ 17-15-31).
    certificationNotFixed: ['ri_statewide', 'ri_pension_board', 'ri_primary_general'],
  },
};

const YEARS = [2026, 2027, 2028] as const;

/** The states of the two newest waves with their FIPS codes, for the display check of their zones. */
const WAVE_ZONE_STATES: readonly (readonly [string, string])[] = [
  ['OK', '40'],
  ['MI', '26'],
  ['ND', '38'],
  ['FL', '12'],
  ['KS', '20'],
  ['AK', '02'],
  ['VT', '50'],
  ['WY', '56'],
  ['CT', '09'],
  ['DE', '10'],
  ['NH', '33'],
  ['RI', '44'],
];

/** True when the GEOID is a five-digit county code that starts with the state's FIPS code. */
function countyOfState(geoid: string, fips: string): boolean {
  return /^\d{5}$/.test(geoid) && geoid.startsWith(fips);
}

describe('time zones', () => {
  it('every wave zone is named for display', async () => {
    const zones = await loadTimezones();
    const problems: string[] = [];
    let overrides = 0;
    for (const [state, fips] of WAVE_ZONE_STATES) {
      const entry = zones.find((zone) => zone.state === state);
      if (entry === undefined) {
        problems.push(`${state}: no entry`);
        continue;
      }
      if (!Object.hasOwn(US_ZONE_NAMES, entry.default)) {
        problems.push(`${state}: ${entry.default} has no display name`);
      }
      for (const override of entry.county_overrides) {
        overrides += 1;
        if (!Object.hasOwn(US_ZONE_NAMES, override.zone)) {
          problems.push(`${state} ${override.county_geoid}: ${override.zone} has no display name`);
        }
        if (!countyOfState(override.county_geoid, fips)) {
          problems.push(`${state} ${override.county_geoid}: not a county of the state`);
        }
      }
    }
    expect(problems).toEqual([]);
    // Michigan's four Central counties, North Dakota's nine and Kansas's four Mountain counties and
    // Florida's nine Central counties, as their unit records give them; Vermont's, Wyoming's,
    // Connecticut's, Delaware's, New Hampshire's and Rhode Island's entries have none.
    expect(overrides).toBe(26);
  });

  it('the display check catches an unnamed zone and a county of another state', () => {
    expect(Object.hasOwn(US_ZONE_NAMES, 'America/Menominee')).toBe(true);
    expect(Object.hasOwn(US_ZONE_NAMES, 'Europe/London')).toBe(false);
    expect(countyOfState('26043', '26')).toBe(true);
    expect(countyOfState('55037', '26')).toBe(false);
    expect(countyOfState('2604', '26')).toBe(false);
  });
});
const PLAN_TEXT = [/plans\//, /milestone/i, /\bresearch\/\d/, /\bR0\d\b/];

/** One office entry of the template as the rules see it, with its scope's jurisdiction kind. */
type EntryRef = { readonly path: string; readonly ref: OfficeRef };

function refRow(input: {
  key: string | null;
  officeType: string;
  kind: OfficeRefRow['jurisdiction_kind'];
  schedule: string;
  trackSet: string;
  partisan: boolean | null;
  termYears: number | null;
  staggerGroup: string | null;
}): OfficeRefRow {
  return {
    slug: 'fixture-office',
    identity: `fixture|${input.key ?? input.officeType}`,
    origin: 's04-expand',
    template_key: input.key,
    office_type_id: input.officeType,
    jurisdiction_key: 'census:000000',
    jurisdiction_kind: input.kind,
    district_key: 'census:000000',
    county_geoid: null,
    party: null,
    party_selection: null,
    partisan: input.partisan,
    schedule: input.schedule,
    track_set: input.trackSet,
    stagger: [],
    stagger_group: input.staggerGroup,
    seats: 1,
    body_size: null,
    term_years: input.termYears,
    pay_annual_cents: null,
    pay_range: null,
    template_seats: null,
    population: 100_000,
  };
}

/** Every office, chamber and federal entry of the template as a rules OfficeRef. */
function entryRefs(state: string, template: StateTemplate): readonly EntryRef[] {
  const kinds = new Map(template.government_types.map((type) => [type.key, type.kind]));
  const out: EntryRef[] = [];
  for (const { path, entry, scope, ownerKey } of templateOfficeEntries(template)) {
    const kind: OfficeRefRow['jurisdiction_kind'] =
      scope === 'government_type'
        ? (kinds.get(ownerKey) ?? 'county')
        : scope === 'special_district'
          ? 'special_district'
          : scope === 'statewide'
            ? 'state'
            : 'party';
    const row = refRow({
      key: entry.key,
      officeType: entry.office_type,
      kind,
      schedule: entry.schedule,
      trackSet: entry.track_set,
      partisan: entry.partisan?.value ?? null,
      termYears: entry.term_years?.value ?? null,
      staggerGroup: null,
    });
    out.push({ path, ref: toRulesOfficeRef(row, state) });
  }
  template.legislature.forEach((chamber, i) => {
    for (const group of chamber.district_groups) {
      const row = refRow({
        key: null,
        officeType: chamber.office_type,
        kind: 'state',
        schedule: chamber.schedule,
        trackSet: chamber.track_set,
        partisan: chamber.partisan?.value ?? null,
        termYears: chamber.term_years?.value ?? null,
        staggerGroup: group.group,
      });
      out.push({
        path: `legislature.${String(i)}.${group.group}`,
        ref: toRulesOfficeRef(row, state),
      });
    }
  });
  for (const [name, officeType, termYears, group] of [
    ['us_house', 'us-house', 2, null],
    ['us_senate', 'us-senate', 6, 'A'],
  ] as const) {
    const entry = template.federal[name];
    const row = refRow({
      key: null,
      officeType,
      kind: 'state',
      schedule: entry.schedule,
      trackSet: entry.track_set,
      partisan: entry.partisan?.value ?? null,
      termYears,
      staggerGroup: group,
    });
    out.push({ path: `federal.${name}`, ref: toRulesOfficeRef(row, state) });
  }
  return out;
}

/** The citation problems of a rule output, as `<where>: <what>` lines; empty when it is sound. */
function citationProblems(where: string, citation: Citation, contestDate: string): string[] {
  const problems: string[] = [];
  if (!citation.sourceUrl.startsWith('https://')) problems.push(`${where}: source not https`);
  if (citation.quote.trim() === '') problems.push(`${where}: empty quote`);
  if (citation.validFrom > contestDate) problems.push(`${where}: validFrom after the contest`);
  return problems;
}

function trackProblems(where: string, track: TrackOut, contestDate: string): string[] {
  const fields = [
    ['opensOn', track.opensOn],
    ['closesOn', track.closesOn],
    ['closesTime', track.closesTime],
    ['petitionOpens', track.petitionOpens],
    ['petitionDue', track.petitionDue],
    ['fee', track.fee],
    ['signatures', track.signatures],
    ['whereToFile', track.whereToFile],
    ['withdrawalDeadline', track.withdrawalDeadline],
    ...track.alternatives.map((alt, i) => [`alternatives.${String(i)}`, alt.signatures] as const),
  ] as const;
  return fields.flatMap(([name, value]) =>
    value === null
      ? []
      : citationProblems(`${where}.${track.track}.${name}`, value.citation, contestDate),
  );
}

let checkLines: readonly TemplateCheckLine[];

beforeAll(async () => {
  checkLines = await checkTemplates({
    templatesDir: defaultTemplatesDir(),
    rulesFor,
    loadReference: () => loadReferenceIds(repoRoot()),
  });
}, 60_000);

for (const [state, expected] of Object.entries(PILOT_EXPECT)) {
  const st = state.toLowerCase();

  describe(`${state} state unit`, () => {
    let text: string;
    let template: StateTemplate;
    let rules: StateRules;

    beforeAll(async () => {
      const file = (await listTemplateFiles(defaultTemplatesDir())).find((f) => f.state === state);
      if (file === undefined) throw new Error(`no template for ${state}`);
      text = await readTemplateFile(file.path);
      template = StateTemplateSchema.parse(parseYaml(text, `data/templates/${st}.yaml`));
      const module = rulesFor(state);
      if (module === null) throw new Error(`no rules module registered for ${state}`);
      rules = module;
    });

    it('item 1: the template validates with the registered module', () => {
      const line = checkLines.find((l) => l.state === state);
      expect(line).toEqual({ state, ok: true, errors: [] });
    });

    it('item 1: every unit kind has a government type', () => {
      const kinds = new Set(template.government_types.map((type) => type.kind));
      for (const kind of expected.unitKinds) {
        if (kind === 'special_district') {
          expect(template.special_districts.length > 0).toBe(!expected.specialDistrictsDeferred);
        } else {
          expect(kinds.has(kind), kind).toBe(true);
        }
      }
    });

    it('item 1: the expected statewide offices are present', () => {
      const present = new Set(template.statewide.map((entry) => entry.office_type));
      expect([...present].sort()).toEqual([...expected.statewideOfficeTypes].sort());
    });

    it('item 1: the first special-district types are decided', () => {
      const classified = new Set(
        template.special_districts.flatMap((block) => block.classifier.function_names),
      );
      const missing = expected.specialDistrictFunctions.filter((name) => !classified.has(name));
      expect(missing).toEqual([]);
    });

    it('item 1: party committee and county pay', () => {
      expect(template.party_committee.selection.value).toBe(expected.partySelection);
      expect(template.county_pay).toBe(expected.countyPay);
      const pension = templateOfficeEntries(template).some(
        ({ entry }) => entry.office_type === 'pension-board',
      );
      expect(pension).toBe(expected.pensionBoard);
    });

    it('item 1: no placeholder and no plan text', () => {
      expect(text.includes('<<placeholder')).toBe(false);
      const lines = text
        .split('\n')
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(({ line }) => PLAN_TEXT.some((pattern) => pattern.test(line)))
        .map(({ n }) => n);
      expect(lines).toEqual([]);
    });

    it("item 2: every entry's schedule and track set answers", () => {
      const problems: string[] = [];
      let contests = 0;
      for (const { path, ref } of entryRefs(state, template)) {
        for (const year of YEARS) {
          let out: readonly ContestOut[];
          try {
            out = rules.contests({ office: ref, year });
          } catch (error) {
            problems.push(`${path} ${String(year)}: contests threw ${String(error)}`);
            continue;
          }
          for (const contest of out) {
            contests += 1;
            const where = `${path} ${contest.date} ${contest.kind}`;
            problems.push(...citationProblems(`${where} date`, contest.dateCitation, contest.date));
            try {
              for (const track of rules.filingTracks({ office: ref, contest })) {
                problems.push(...trackProblems(where, track, contest.date));
              }
            } catch (error) {
              problems.push(`${where}: filingTracks threw ${String(error)}`);
            }
          }
        }
      }
      expect(problems).toEqual([]);
      expect(contests).toBeGreaterThan(0);
    });

    it('item 2: holidays and certification are cited', () => {
      const problems: string[] = [];
      for (let year = 2024; year <= 2030; year += 1) {
        for (const holiday of rules.holidays(year).holidays) {
          problems.push(
            ...citationProblems(`holiday ${holiday.date}`, holiday.citation, '9999-12-31'),
          );
        }
      }
      let generals = 0;
      for (const { path, ref } of entryRefs(state, template)) {
        if (!path.startsWith('statewide.') && !path.startsWith('federal.')) continue;
        for (const year of YEARS) {
          for (const contest of rules.contests({ office: ref, year })) {
            if (contest.kind !== 'general') continue;
            generals += 1;
            const certified = rules.certificationDate({ office: ref, contest });
            const notFixed = expected.certificationNotFixed ?? [];
            if (notFixed.includes(ref.schedule) || notFixed.includes(ref.templateKey)) {
              if (certified !== null) {
                problems.push(`${path} ${contest.date}: a day where the statute fixes none`);
              }
              continue;
            }
            if (certified === null) {
              problems.push(`${path} ${contest.date}: no certification date`);
              continue;
            }
            if (certified.value <= contest.date) {
              problems.push(`${path} ${contest.date}: certified on or before the contest`);
            }
            problems.push(
              ...citationProblems(
                `${path} ${contest.date} certification`,
                certified.citation,
                contest.date,
              ),
            );
          }
        }
      }
      expect(problems).toEqual([]);
      expect(generals).toBeGreaterThan(0);
    });

    it('item 2: county pay where the statute sets it', () => {
      const refs = entryRefs(state, template);
      const byPath = new Map(templateOfficeEntries(template).map((e) => [e.path, e.entry]));
      const problems: string[] = [];
      let countyPayEntries = 0;
      for (const { path, ref } of refs) {
        const entry = byPath.get(path);
        if (template.county_pay === 'local') {
          if (ref.jurisdictionKind !== 'county') continue;
          for (const year of YEARS) {
            if (rules.countyPay({ office: ref, year }) !== null) {
              problems.push(
                `${path} ${String(year)}: county pay where the statute leaves it local`,
              );
            }
          }
          continue;
        }
        if (entry?.pay === null || entry?.pay === undefined || !('rule' in entry.pay)) continue;
        countyPayEntries += 1;
        for (const population of [10_000, 1_000_000]) {
          const countyGeoid = expected.countyPayCounty ?? ref.countyGeoid;
          const pay = rules.countyPay({ office: { ...ref, population, countyGeoid }, year: 2026 });
          const where = `${path} population ${String(population)}`;
          if (pay === null) {
            // A mixed state's entry with no cited amount resolves to null, "not known yet" (D-902).
            if (template.county_pay === 'statute') problems.push(`${where}: no county pay`);
            continue;
          }
          if (!Number.isInteger(pay.value.amountCents) || pay.value.amountCents < 0) {
            problems.push(`${where}: an amount that is not whole cents`);
          }
          problems.push(...citationProblems(`${where} county pay`, pay.citation, '9999-12-31'));
        }
      }
      expect(problems).toEqual([]);
      if (template.county_pay !== 'local') {
        expect(countyPayEntries > 0).toBe(expected.countyPayRuleEntries);
      }
    });

    it('item 3: the fixtures are listed and present', async () => {
      const dir = join(repoRoot(), 'packages', 'rules', 'src', '__fixtures__', st);
      // A state built by office family keeps each family's fixtures and index in a folder (D-950).
      const entries = await readdir(dir, { recursive: true });
      const files = entries.filter((name) => name.endsWith('.fixtures.ts'));
      const indexes = entries.filter((name) => name === 'index.ts' || name.endsWith('/index.ts'));
      let imports = 0;
      for (const name of indexes) {
        const index = await readFile(join(dir, name), 'utf8');
        // A file both imported and re-exported by one index counts once.
        imports += new Set(
          [...index.matchAll(/from '\.\/([^'/]+\.fixtures)\.ts'/g)].map((m) => m[1]),
        ).size;
      }
      expect(imports).toBe(files.length);
      expect(files.length).toBeGreaterThanOrEqual(3);
      await expect(
        access(join(repoRoot(), 'packages', 'rules', 'src', 'states', `${st}.test.ts`)),
      ).resolves.toBeUndefined();
      const info = await rulesFixtureInfo(repoRoot(), state);
      expect(info.files).toBe(files.length);
      expect(info.newestRetrievedOn).not.toBeNull();
    });

    it('item 6: the time zone entry exists', async () => {
      const entry = (await loadTimezones()).find((zone) => zone.state === state);
      expect(entry).toBeDefined();
      // Hawaii keeps standard time all year in its own zone (49 CFR 71.12).
      expect(/^(America|Pacific)\//.test(entry?.default ?? '')).toBe(true);
      expect(entry?.source_url.startsWith('https://')).toBe(true);
      expect(entry?.quote.trim()).not.toBe('');
      expect(entry?.citation.trim()).not.toBe('');
    });

    it('item 7: legislators map to districts', () => {
      const mapper = mapperFor(state, expected.fips);
      for (const chamber of expected.chambers) {
        const side = chamber.officeType === 'state-senate' ? 'upper' : 'lower';
        if (chamber.labels !== undefined) {
          for (const [label, geoid] of chamber.labels) {
            expect(mapper(side, label), label).toBe(geoid);
          }
          continue;
        }
        const highest = String(chamber.highest);
        expect(mapper(side, '1')).toBe(`${expected.fips}001`);
        expect(mapper(side, highest)).toBe(`${expected.fips}${highest.padStart(3, '0')}`);
      }
      expect(template.legislature.map((c) => c.office_type)).toEqual(
        expected.chambers.map((c) => c.officeType),
      );
    });

    it('the module answers rulesFor', () => {
      expect(rules.state).toBe(state);
      expect(template.name).toBe(expected.name);
    });
  });
}
