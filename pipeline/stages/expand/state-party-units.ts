// State, legislative-district, and municipal/ward political party committee jurisdictions and
// offices beyond county-level party units:
// - State party units (`party:<ST>:state:<party>`) with State Party Chair, statewide committee
//   members, and per-State-Senate-district (and where statutory, per-State-House-district) seat
//   groups using dedicated `party:` district keys so party posts never collide with public seats.
// - Standalone State Senate district party units (`party:<ST>:sldu:<geoid>:<party>`) for Rhode
//   Island and West Virginia statutory senatorial district committees.
// - State Representative district party units (`party:NH:sldl:...`) covering all 203 New Hampshire
//   House districts (164 base districts plus 39 statutory floterial districts under RSA 662:5) for
//   state party convention delegates (RSA 653:6, RSA 662:6).
// - Municipal and ward party committee units for Rhode Island (R.I. Gen. Laws § 17-12-6) and
//   municipal party committee units plus county-level State Committee offices for New Jersey
//   (N.J.S.A. 19:5-2, 19:5-4b).
//
// Every jurisdiction created here carries `kind: 'party'` and `parent_key: null` so party officers
// and committee members never appear as public officials on a state or municipal government page.
import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BGeometrySchema,
  BJurisdictionSchema,
  kebab,
} from '@citizenrun/shared';
import type {
  BDistrict,
  BDistrictFallback,
  BGeometry,
  BJurisdiction,
  FieldMetaRow,
} from '@citizenrun/shared';
import { officeIdentity } from '../../lib/slug.ts';
import type { PartyCommittee, StateTemplate } from '../../templates/schema.ts';
import { GeometryInputMissing } from '../shared/geometry-rows.ts';
import { resolveWardDistrictKey, targetWardUnitGeoid } from './offices.ts';
import type { DraftOffice, OfficeContext } from './offices.ts';
import { partyLabel } from './party.ts';
import type { FallbackRowFn, PartyDraft } from './party.ts';
import type { UnionRowFn } from './statewide.ts';
import type { ExpandUnit } from './units.ts';

const STATE_PREFIX = 'tiger:state:';
const SLDU_PREFIX = 'tiger:sldu:';
const SLDL_PREFIX = 'tiger:sldl:';
const COUNTY_PREFIX = 'tiger:county:';

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

function stripMunicipalSuffix(name: string): string {
  return name.replace(/\s+(?:city|town|borough|township|village)$/iu, '').trim();
}

function normalizedPlaceStem(name: string): string {
  return stripMunicipalSuffix(name)
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function unitPid(unit: ExpandUnit): string {
  return unit.key.startsWith('census:') ? unit.key.slice('census:'.length) : unit.key;
}

function numericWards(count: number): readonly string[] {
  return Array.from({ length: count }, (_, idx) => String(idx + 1));
}

function wardKeyTag(wardLabel: string): string {
  return /^\d+$/u.test(wardLabel)
    ? `w${wardLabel.padStart(2, '0')}`
    : `w${wardLabel.toLowerCase()}`;
}

/**
 * Seven Rhode Island cities divided into official voting wards (48 wards total) under their home
 * rule charters and R.I. Gen. Laws § 17-12-6 (Woonsocket elects its council at large and keeps a
 * single city committee per party).
 */
export const RI_WARDED_CITIES: Readonly<Record<string, readonly string[]>> = {
  'central falls': numericWards(5),
  cranston: numericWards(6),
  'east providence': numericWards(4),
  newport: numericWards(3),
  pawtucket: numericWards(6),
  providence: numericWards(15),
  warwick: numericWards(9),
};

export type StatePartySpec = {
  readonly stateName: string;
  readonly committeeTitle: string;
  readonly selection: 'primary_ballot' | 'party_meeting' | 'caucus';
  readonly termYears: number | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly citation: string;
  readonly slduSeats?: {
    readonly seats: number;
    readonly placeholder: boolean;
    readonly selection: 'primary_ballot' | 'party_meeting';
    readonly termYears: number | null;
    readonly titlePrefix?: string;
    readonly sourceUrl: string;
    readonly quote: string;
    readonly citation: string;
  };
  readonly standaloneSlduCommittee?: {
    readonly bodyName: string;
    readonly memberTitle: string;
    readonly selection: 'primary_ballot' | 'party_meeting';
    readonly termYears: number | null;
    readonly sourceUrl: string;
    readonly quote: string;
    readonly citation: string;
  };
  readonly sldlCommittee?: {
    readonly titlePrefix: string;
    readonly selection: 'primary_ballot' | 'party_meeting';
    readonly termYears: number | null;
    readonly sourceUrl: string;
    readonly quote: string;
    readonly citation: string;
  };
  readonly congressionalCommittee?: {
    readonly title: string;
    readonly selection: 'primary_ballot' | 'party_meeting';
    readonly termYears: number | null;
    readonly sourceUrl: string;
    readonly quote: string;
    readonly citation: string;
  };
};

export const STATE_PARTY_SPECS: Readonly<Record<string, StatePartySpec>> = {
  TX: {
    stateName: 'Texas',
    committeeTitle: 'State Executive Committee Member',
    selection: 'party_meeting',
    termYears: 2,
    sourceUrl: 'https://tcss.legis.texas.gov/resources/EL/htm/EL.171.htm',
    quote:
      'The state executive committee consists of a chair, a vice chair, and two members from each state senatorial district.',
    citation: 'Tex. Elec. Code § 171.002(a)-(b)',
    slduSeats: {
      seats: 2,
      placeholder: false,
      selection: 'party_meeting',
      termYears: 2,
      sourceUrl: 'https://tcss.legis.texas.gov/resources/EL/htm/EL.171.htm',
      quote: 'two members from each state senatorial district.',
      citation: 'Tex. Elec. Code § 171.002(b)',
    },
  },
  MA: {
    stateName: 'Massachusetts',
    committeeTitle: 'State Committee Member',
    selection: 'primary_ballot',
    termYears: 4,
    sourceUrl: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter52/Section1',
    quote:
      'Each political party shall, in the manner herein provided, elect a state committee from among its members, to consist of one man and one woman from each senatorial district',
    citation: 'M.G.L. c. 52, § 1',
    slduSeats: {
      seats: 2,
      placeholder: false,
      selection: 'primary_ballot',
      termYears: 4,
      sourceUrl: 'https://malegislature.gov/Laws/GeneralLaws/PartI/TitleVIII/Chapter52/Section1',
      quote: 'to consist of one man and one woman from each senatorial district',
      citation: 'M.G.L. c. 52, § 1',
    },
  },
  IA: {
    stateName: 'Iowa',
    committeeTitle: 'State Central Committee Member',
    selection: 'caucus',
    termYears: 2,
    sourceUrl: 'https://www.legis.iowa.gov/docs/code/43.111.pdf',
    quote:
      'The state central committee shall consist of at least two members from each congressional district.',
    citation: 'Iowa Code § 43.111',
  },
  NJ: {
    stateName: 'New Jersey',
    committeeTitle: 'State Committee Member',
    selection: 'party_meeting',
    termYears: 4,
    sourceUrl: 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml',
    quote:
      'A political party may nominate candidates for public office at primary elections provided for in this Title, elect committees for the party within the State, county or municipality, as the case may be',
    citation: 'N.J.S.A. 19:5-1, 19:5-4b',
  },
  IL: {
    stateName: 'Illinois',
    committeeTitle: 'State Central Committee Member',
    selection: 'primary_ballot',
    termYears: 4,
    sourceUrl: 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-8.htm',
    quote:
      'The State central committee shall be composed of one or two members from each congressional district in the State',
    citation: '10 ILCS 5/7-8(a)',
  },
  RI: {
    stateName: 'Rhode Island',
    committeeTitle: 'State Committee Member',
    selection: 'primary_ballot',
    termYears: 2,
    sourceUrl: 'https://webserver.rilegislature.gov/Statutes/TITLE17/17-12/17-12-1.htm',
    quote:
      'Each political party shall have a state committee which shall be composed and elected as provided in this chapter.',
    citation: 'R.I. Gen. Laws §§ 17-12-1, 17-12-2',
    standaloneSlduCommittee: {
      bodyName: 'Senatorial District Committee',
      memberTitle: 'Senatorial District Committee Member',
      selection: 'primary_ballot',
      termYears: 2,
      sourceUrl: 'https://webserver.rilegislature.gov/Statutes/TITLE17/17-12/17-12-7.htm',
      quote:
        'The members of the several ward and town committees in each senatorial and representative district shall constitute the senatorial and representative district committees',
      citation: 'R.I. Gen. Laws §§ 17-12-7, 17-15-7(b)',
    },
    sldlCommittee: {
      titlePrefix: 'Representative District Committee Member',
      selection: 'primary_ballot',
      termYears: 2,
      sourceUrl: 'https://webserver.rilegislature.gov/Statutes/TITLE17/17-12/17-12-7.htm',
      quote:
        'At the primary elections the members of ward, town, and district committees of the respective political parties shall be elected.',
      citation: 'R.I. Gen. Laws §§ 17-12-7, 17-15-7(b)',
    },
  },
  NH: {
    stateName: 'New Hampshire',
    committeeTitle: 'State Committee Officer',
    selection: 'party_meeting',
    termYears: 2,
    sourceUrl: 'https://gc.nh.gov/rsa/html/LXIII/667/667-mrg.htm',
    quote:
      'The members of several committees thus chosen shall constitute the state committee of the party.',
    citation: 'RSA 667:21, 667:22',
  },
  WV: {
    stateName: 'West Virginia',
    committeeTitle: 'State Executive Committee Member',
    selection: 'primary_ballot',
    termYears: 4,
    sourceUrl: 'https://code.wvlegislature.gov/3-1-9/',
    quote:
      'Every fourth year at the primary election, the voters of each political party in each state senatorial district shall elect four members consisting of two male members and two female members of the state executive committee of the party.',
    citation: 'W. Va. Code § 3-1-9(a)',
    slduSeats: {
      seats: 4,
      placeholder: false,
      selection: 'primary_ballot',
      termYears: 4,
      sourceUrl: 'https://code.wvlegislature.gov/3-1-9/',
      quote:
        'the voters of each political party in each state senatorial district shall elect four members consisting of two male members and two female members of the state executive committee of the party.',
      citation: 'W. Va. Code § 3-1-9(a)',
    },
    standaloneSlduCommittee: {
      bodyName: 'Senatorial Executive Committee',
      memberTitle: 'Senatorial Executive Committee Member',
      selection: 'primary_ballot',
      termYears: 4,
      sourceUrl: 'https://code.wvlegislature.gov/3-1-9/',
      quote:
        'There shall be a congressional executive committee, a state senatorial executive committee, and a delegate district executive committee for each political party',
      citation: 'W. Va. Code § 3-1-9(b)',
    },
    sldlCommittee: {
      titlePrefix: 'Delegate Executive Committee Member',
      selection: 'primary_ballot',
      termYears: 4,
      sourceUrl: 'https://code.wvlegislature.gov/3-1-9/',
      quote:
        'There shall be a congressional executive committee, a state senatorial executive committee, and a delegate district executive committee for each political party',
      citation: 'W. Va. Code § 3-1-9(b)',
    },
    congressionalCommittee: {
      title: 'Congressional Executive Committee Member',
      selection: 'primary_ballot',
      termYears: 4,
      sourceUrl: 'https://code.wvlegislature.gov/3-1-9/',
      quote:
        'There shall be a congressional executive committee, a state senatorial executive committee, and a delegate district executive committee for each political party',
      citation: 'W. Va. Code § 3-1-9(b)',
    },
  },
  TN: {
    stateName: 'Tennessee',
    committeeTitle: 'State Executive Committee Member',
    selection: 'primary_ballot',
    termYears: 4,
    sourceUrl:
      'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.02.html',
    quote:
      "In each party's primary, its voters in each senatorial district shall elect one (1) man and one (1) woman as members of the state executive committee.",
    citation: 'Tenn. Code Ann. § 2-13-103',
    slduSeats: {
      seats: 2,
      placeholder: false,
      selection: 'primary_ballot',
      termYears: 4,
      sourceUrl:
        'https://unicourt.github.io/cic-code-tn/transforms/tn/octn/r76/gov.tn.tca.title.02.html',
      quote:
        "In each party's primary, its voters in each senatorial district shall elect one (1) man and one (1) woman as members of the state executive committee.",
      citation: 'Tenn. Code Ann. § 2-13-103',
    },
  },
  ME: {
    stateName: 'Maine',
    committeeTitle: 'State Committee Member',
    selection: 'caucus',
    termYears: 2,
    sourceUrl: 'https://legislature.maine.gov/statutes/21-A/title21-Asec321.html',
    quote: 'Each party holds a state convention to elect its state committee.',
    citation: '21-A M.R.S. § 321',
  },
  LA: {
    stateName: 'Louisiana',
    committeeTitle: 'State Central Committee Member',
    selection: 'primary_ballot',
    termYears: 4,
    sourceUrl: 'https://legis.la.gov/legis/LawPrint.aspx?d=81579',
    quote:
      'Members of the state central committee of a recognized political party shall be elected every four years at the same time as the presidential preference primary election.',
    citation: 'La. R.S. 18:443',
  },
  CA: {
    stateName: 'California',
    committeeTitle: 'State Central Committee Member',
    selection: 'party_meeting',
    termYears: 2,
    sourceUrl:
      'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=7150',
    quote: 'Each qualified political party maintains a state central committee.',
    citation: 'Cal. Elec. Code §§ 7150, 7350',
  },
  AL: {
    stateName: 'Alabama',
    committeeTitle: 'State Executive Committee Member',
    selection: 'primary_ballot',
    termYears: 4,
    sourceUrl:
      'https://alaleg.gov/files/pdf/lsa/ALI/election_handbook/Elect_Hndbk_20th_edition/chapters/law-institute-final-chapter-2.pdf',
    quote:
      'State and county executive committees may, by resolution, require their members be elected.',
    citation: 'Ala. Code §§ 17-13-44, 17-13-45',
  },
  CT: {
    stateName: 'Connecticut',
    committeeTitle: 'State Central Committee Member',
    selection: 'party_meeting',
    termYears: 2,
    sourceUrl: 'https://www.cga.ct.gov/current/pub/chap_153.htm',
    quote:
      'Each party shall maintain a state central committee organized in accordance with its party rules.',
    citation: 'Conn. Gen. Stat. § 9-374',
    slduSeats: {
      seats: 2,
      placeholder: false,
      selection: 'party_meeting',
      termYears: 2,
      sourceUrl: 'https://www.ctdems.org/dscc',
      quote: "Two members are elected from each of CT's 36 state senate districts",
      citation: 'Conn. Gen. Stat. § 9-374; Democratic and Republican State Central Committee Rules',
    },
  },
};

/**
 * All 39 New Hampshire statutory floterial State Representative districts under RSA 662:5 (2022
 * apportionment), mapped to their exact component TIGER SLDL district codes (`tiger:sldl:33XXX`).
 * Under RSA 653:6 and RSA 662:6, each party elects state convention delegates from every state
 * representative district (both the 164 base districts and these 39 floterial districts).
 */
export type NhFloterialDistrict = {
  readonly county: string;
  readonly district: number;
  readonly slug: string;
  readonly components: readonly string[];
  readonly seats: number;
};

export const NH_FLOTERIAL_DISTRICTS: readonly NhFloterialDistrict[] = [
  { county: 'Belknap', district: 8, slug: 'belknap-8', components: ['33003', '33004'], seats: 2 },
  { county: 'Carroll', district: 7, slug: 'carroll-7', components: ['33105', '33106'], seats: 1 },
  { county: 'Carroll', district: 8, slug: 'carroll-8', components: ['33103', '33104'], seats: 2 },
  {
    county: 'Cheshire',
    district: 15,
    slug: 'cheshire-15',
    components: ['33201', '33202', '33203', '33204', '33205', '33206'],
    seats: 2,
  },
  {
    county: 'Cheshire',
    district: 16,
    slug: 'cheshire-16',
    components: ['33207', '33208', '33209'],
    seats: 1,
  },
  {
    county: 'Cheshire',
    district: 17,
    slug: 'cheshire-17',
    components: ['33210', '33211', '33212'],
    seats: 1,
  },
  {
    county: 'Cheshire',
    district: 18,
    slug: 'cheshire-18',
    components: ['33213', '33214'],
    seats: 2,
  },
  { county: 'Coos', district: 7, slug: 'coos-7', components: ['33304', '33305'], seats: 1 },
  {
    county: 'Grafton',
    district: 17,
    slug: 'grafton-17',
    components: ['33413', '33414', '33415'],
    seats: 1,
  },
  {
    county: 'Grafton',
    district: 18,
    slug: 'grafton-18',
    components: ['33409', '33410', '33411', '33416'],
    seats: 1,
  },
  {
    county: 'Hillsborough',
    district: 37,
    slug: 'hillsborough-37',
    components: ['33534', '33543'],
    seats: 1,
  },
  {
    county: 'Hillsborough',
    district: 38,
    slug: 'hillsborough-38',
    components: ['33513', '33514'],
    seats: 2,
  },
  {
    county: 'Hillsborough',
    district: 39,
    slug: 'hillsborough-39',
    components: ['33515', '33516', '33520'],
    seats: 2,
  },
  {
    county: 'Hillsborough',
    district: 40,
    slug: 'hillsborough-40',
    components: ['33518', '33519', '33521', '33522', '33523'],
    seats: 4,
  },
  {
    county: 'Hillsborough',
    district: 41,
    slug: 'hillsborough-41',
    components: ['33517', '33524', '33525', '33526'],
    seats: 3,
  },
  {
    county: 'Hillsborough',
    district: 44,
    slug: 'hillsborough-44',
    components: ['33528', '33529'],
    seats: 2,
  },
  {
    county: 'Hillsborough',
    district: 45,
    slug: 'hillsborough-45',
    components: ['33535', '33536'],
    seats: 1,
  },
  {
    county: 'Merrimack',
    district: 25,
    slug: 'merrimack-25',
    components: ['33602', '33603'],
    seats: 1,
  },
  {
    county: 'Merrimack',
    district: 26,
    slug: 'merrimack-26',
    components: ['33601', '33604', '33605'],
    seats: 1,
  },
  {
    county: 'Merrimack',
    district: 27,
    slug: 'merrimack-27',
    components: ['33610', '33611', '33614'],
    seats: 2,
  },
  {
    county: 'Merrimack',
    district: 28,
    slug: 'merrimack-28',
    components: ['33615', '33616', '33617'],
    seats: 1,
  },
  {
    county: 'Merrimack',
    district: 29,
    slug: 'merrimack-29',
    components: ['33618', '33623', '33624'],
    seats: 1,
  },
  {
    county: 'Merrimack',
    district: 30,
    slug: 'merrimack-30',
    components: ['33619', '33620', '33621', '33622'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 31,
    slug: 'rockingham-31',
    components: ['33702', '33703'],
    seats: 2,
  },
  {
    county: 'Rockingham',
    district: 32,
    slug: 'rockingham-32',
    components: ['33706', '33707', '33708'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 33,
    slug: 'rockingham-33',
    components: ['33710', '33711', '33712'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 34,
    slug: 'rockingham-34',
    components: ['33714', '33715'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 35,
    slug: 'rockingham-35',
    components: ['33716', '33717'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 36,
    slug: 'rockingham-36',
    components: ['33719', '33720'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 37,
    slug: 'rockingham-37',
    components: ['33721', '33722'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 38,
    slug: 'rockingham-38',
    components: ['33723', '33724'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 39,
    slug: 'rockingham-39',
    components: ['33726', '33727', '33728'],
    seats: 1,
  },
  {
    county: 'Rockingham',
    district: 40,
    slug: 'rockingham-40',
    components: ['33729', '33730'],
    seats: 1,
  },
  {
    county: 'Strafford',
    district: 18,
    slug: 'strafford-18',
    components: ['33803', '33804'],
    seats: 1,
  },
  {
    county: 'Strafford',
    district: 19,
    slug: 'strafford-19',
    components: ['33805', '33806', '33807', '33808', '33809'],
    seats: 3,
  },
  {
    county: 'Strafford',
    district: 20,
    slug: 'strafford-20',
    components: ['33810', '33811'],
    seats: 1,
  },
  {
    county: 'Strafford',
    district: 21,
    slug: 'strafford-21',
    components: ['33813', '33814', '33815', '33816', '33817'],
    seats: 3,
  },
  {
    county: 'Sullivan',
    district: 7,
    slug: 'sullivan-7',
    components: ['33902', '33903'],
    seats: 1,
  },
  {
    county: 'Sullivan',
    district: 8,
    slug: 'sullivan-8',
    components: ['33904', '33905', '33906'],
    seats: 2,
  },
];

const NH_DELEGATE_SOURCE_URL = 'https://gc.nh.gov/rsa/html/LXIII/653/653-6.htm';
const NH_DELEGATE_QUOTE =
  'At every state primary election, the voters of each state representative district shall elect delegates to each state party convention.';
const NH_DELEGATE_CITATION = 'RSA 653:6, RSA 662:6';

const RI_LOCAL_SOURCE_URL =
  'https://webserver.rilegislature.gov/Statutes/TITLE17/17-12/17-12-6.htm';
const RI_LOCAL_QUOTE =
  'The party voters of each political party in each ward of each of the cities of the state shall, biennially, in every even year, at the primary election held to nominate party candidates, elect a ward committee for each ward';
const RI_LOCAL_CITATION = 'R.I. Gen. Laws §§ 17-12-6, 17-12-9';

const NJ_MUNI_SOURCE_URL = 'https://nj.gov/state/dos-statutes-elections-19-01-09.shtml';
const NJ_MUNI_QUOTE =
  'The members of the municipal committees of political parties shall consist of the elected members of the county committee resident in the respective municipalities.';
const NJ_MUNI_CITATION = 'N.J.S.A. 19:5-2';

const CA_ADEM_SOURCE_URL =
  'https://cadem.org/wp-content/uploads/2025/03/2025-ADEM-Results_Tie-Breaker-Results.pdf';
const CA_ADEM_QUOTE =
  'Assembly District Election Meetings (ADEM) elect 14 Assembly District Delegates and 1 Executive Board member per California Assembly District.';
const CA_ADEM_CITATION = 'California Democratic Party Bylaws, Art. II, §§ 3-4';

const AL_SDEC_SOURCE_URL = 'https://aldemocrats.org/bylaws';
const AL_SDEC_QUOTE =
  'Each Alabama House district elects one female member and one male member to the State Democratic Executive Committee at the gubernatorial primary for a four-year term.';
const AL_SDEC_CITATION = 'Alabama Democratic Party Bylaws; Ala. Code § 17-13-45';

function makePartyOfficeDraft(input: {
  readonly identityKey: string;
  readonly jurisdictionKey: string;
  readonly jurisdictionName: string;
  readonly districtKey: string;
  readonly officeTypeId: 'party-committee' | 'party-precinct-committee';
  readonly title: string;
  readonly seats: number;
  readonly placeholder: boolean;
  readonly termYears: number | null;
  readonly party: string;
  readonly partySelection: 'primary_ballot' | 'party_meeting' | 'caucus';
  readonly countyGeoid: string | null;
  readonly statewide: boolean;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly citation: string;
  readonly checkedAt: string;
}): PartyDraft {
  const identity = officeIdentity(input.jurisdictionKey, input.identityKey, input.districtKey);
  const meta: FieldMetaRow = {
    source_url: input.sourceUrl,
    quote: input.quote,
    confidence: 'medium',
    checked_at: input.checkedAt,
    rule_citation: input.citation,
  };
  const fieldMeta: Record<string, FieldMetaRow> = {
    partisan: meta,
    party_selection: meta,
  };
  if (!input.placeholder) {
    fieldMeta['seats'] = meta;
  }
  if (input.termYears !== null) {
    fieldMeta['term_years'] = meta;
  }
  const draft: DraftOffice = {
    identity,
    jurisdictionName: input.jurisdictionName,
    office: {
      jurisdiction_key: input.jurisdictionKey,
      district_key: input.districtKey,
      office_type_id: input.officeTypeId,
      title: input.title,
      placeholder: input.placeholder,
      seats: input.seats,
      body_size: null,
      vacant_seats_up_next: null,
      term_years: input.termYears,
      term_limit_terms: null,
      partisan: true,
      party_selection: input.partySelection,
      electorate: null,
      pay_annual_cents: null,
      pay_kind: null,
      pay_amount_cents: null,
      pay_period: null,
      pay_change_note: null,
      pay_max_cents: null,
      pay_max_period: null,
      pay_max_annual_cents: null,
      benefits: null,
      hours_per_week: null,
      full_time: null,
      meeting_times: null,
      fits_day_job: null,
      filing_fee_cents: null,
      signatures_required: null,
      where_to_file: null,
      eligibility: null,
      field_meta: fieldMeta,
    },
    powers: [],
    ref: {
      identity,
      origin: 's04-expand',
      template_key: null,
      office_type_id: input.officeTypeId,
      jurisdiction_key: input.jurisdictionKey,
      jurisdiction_kind: 'party',
      district_key: input.districtKey,
      county_geoid: input.countyGeoid,
      party: input.party,
      party_selection: input.partySelection,
      partisan: true,
      schedule: null,
      track_set: null,
      stagger: [],
      stagger_group: null,
      seats: input.seats,
      body_size: null,
      term_years: input.termYears,
      pay_annual_cents: null,
      pay_range: null,
      template_seats: input.placeholder ? null : input.seats,
      population: null,
    },
    seatsUpNext: 'none',
    statewide: input.statewide,
  };
  return draft;
}

/**
 * Formats a clean district label from a TIGER `sldu` or `sldl` district name:
 * - `'State Senate District 1'` -> `'State Senate District 1'`
 * - `'State Senate District 01'` -> `'State Senate District 1'`
 * - `'State Senate District First Middlesex'` -> `'First Middlesex'`
 * - `'State House District Belknap 01'` -> `'Belknap District 1'`
 * - `'State House District 12'` -> `'State House District 12'`
 */
export function cleanLegislativeDistrictLabel(
  kind: 'sldu' | 'sldl',
  rawName: string,
  state: string,
): string {
  const trimmed = rawName.trim().replace(/\s+/gu, ' ');
  if (kind === 'sldu') {
    const namedMa = /^State\s+Senate\s+District\s+([A-Za-z].+)$/iu.exec(trimmed);
    if (namedMa?.[1] !== undefined && state === 'MA') {
      return namedMa[1].trim();
    }
    const numbered = /^State\s+Senate\s+District\s+0*(\d+[A-Z]?)$/iu.exec(trimmed);
    if (numbered?.[1] !== undefined) {
      return `State Senate District ${numbered[1]}`;
    }
    return trimmed;
  }
  const nhHouse = /^State\s+House\s+District\s+([A-Za-z]+)\s+0*(\d+)$/iu.exec(trimmed);
  if (nhHouse?.[1] !== undefined && nhHouse[2] !== undefined && state === 'NH') {
    return `${nhHouse[1]} District ${nhHouse[2]}`;
  }
  const numbered = /^State\s+(?:House|Assembly)\s+District\s+0*(\d+[A-Z]?)$/iu.exec(trimmed);
  if (numbered?.[1] !== undefined) {
    return state === 'CA'
      ? `Assembly District ${numbered[1]}`
      : `State House District ${numbered[1]}`;
  }
  return trimmed;
}

function parseNhBaseHouseDistrict(
  rawName: string,
): { readonly county: string; readonly number: number } | null {
  const m = /^State\s+House\s+District\s+([A-Za-z]+)\s+0*(\d+)$/iu.exec(rawName.trim());
  if (m?.[1] === undefined || m[2] === undefined) return null;
  return { county: m[1], number: Number(m[2]) };
}

function resolveViaGeometry(
  unit: ExpandUnit,
  geometry: ReadonlyMap<string, BGeometry>,
): { readonly viaKeys: readonly string[]; readonly viaRows: readonly BGeometry[] } {
  const viaKeys = unit.exactViaKeys.length > 0 ? unit.exactViaKeys : [unit.ownDistrictKey];
  const viaRows = viaKeys.map((key) => {
    const row = geometry.get(key);
    if (row === undefined) {
      throw new GeometryInputMissing(key);
    }
    return row;
  });
  return { viaKeys, viaRows };
}

function isExactUnitOutline(unit: ExpandUnit): boolean {
  return (
    !unit.ownDistrictKey.startsWith('county_approx:') &&
    !unit.ownDistrictKey.startsWith('parent_fallback:')
  );
}

export type StatePartyUnitsOutput = {
  readonly jurisdictions: readonly BJurisdiction[];
  readonly districts: readonly BDistrict[];
  readonly fallbacks: readonly BDistrictFallback[];
  readonly geometry: readonly BGeometry[];
  readonly drafts: readonly PartyDraft[];
};

/**
 * Expands state party committee units, state senate district seat groups and standalone district
 * party units, New Hampshire state representative district convention delegate units (all 164
 * base plus 39 floterial House districts), Rhode Island town/city/ward party units, and New Jersey
 * municipal party units plus county-scoped State Committee offices.
 */
export async function stateAndDistrictPartyCommittees(input: {
  readonly state: string;
  readonly stateFips?: string | undefined;
  readonly stateName?: string | undefined;
  readonly template: StateTemplate;
  readonly committee: PartyCommittee;
  readonly ctx: OfficeContext;
  readonly districts: readonly BDistrict[];
  readonly geometry: ReadonlyMap<string, BGeometry>;
  readonly countyZone?: ((countyGeoid: string) => string | null) | undefined;
  readonly fallbackRow: FallbackRowFn;
  readonly unionRow?: UnionRowFn | undefined;
  readonly units?: readonly ExpandUnit[] | undefined;
}): Promise<StatePartyUnitsOutput> {
  const jurisdictions: BJurisdiction[] = [];
  const districts: BDistrict[] = [];
  const fallbacks: BDistrictFallback[] = [];
  const geometry: BGeometry[] = [];
  const drafts: PartyDraft[] = [];

  const spec = STATE_PARTY_SPECS[input.state];
  if (spec === undefined) {
    return { jurisdictions, districts, fallbacks, geometry, drafts };
  }

  const state = input.state;
  const stateName = input.stateName ?? spec.stateName;
  const checkedAt = input.ctx.now.toISOString();
  const stateDistrict = input.districts.find((d) => d.source_key.startsWith(STATE_PREFIX));
  const slduDistricts = input.districts
    .filter((d) => d.source_key.startsWith(SLDU_PREFIX))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));
  const sldlDistricts = input.districts
    .filter((d) => d.source_key.startsWith(SLDL_PREFIX))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));

  const stateFips =
    input.stateFips ??
    (stateDistrict !== undefined ? stateDistrict.source_key.slice(STATE_PREFIX.length) : undefined);

  async function addPartyDistrict(
    districtKey: string,
    jurisdictionKey: string,
    name: string,
    viaKeys: readonly string[],
    viaRows: readonly BGeometry[],
    exact = false,
  ): Promise<void> {
    if (exact) {
      const single = viaRows.length === 1 ? viaRows[0] : undefined;
      if (single !== undefined && single.lookup_wkb !== null && single.display_wkb !== null) {
        const exactGeom = BGeometrySchema.parse({ ...single, source_key: districtKey });
        geometry.push(exactGeom);
        districts.push(
          BDistrictSchema.parse({
            source_key: districtKey,
            jurisdiction_key: jurisdictionKey,
            name,
            level: 'special',
            geometry_quality: 'exact',
            geom_hash: exactGeom.geom_hash,
            population: null,
            population_18: null,
            lean: null,
            lean_basis: null,
            field_meta: {},
          }),
        );
        return;
      }
      if (
        viaRows.length > 1 &&
        input.unionRow !== undefined &&
        stateFips !== undefined &&
        viaRows.every((row) => row.lookup_wkb !== null)
      ) {
        const dissolved = await input.unionRow(districtKey, viaRows, stateFips);
        if (dissolved.lookup_wkb !== null && dissolved.display_wkb !== null) {
          geometry.push(dissolved);
          districts.push(
            BDistrictSchema.parse({
              source_key: districtKey,
              jurisdiction_key: jurisdictionKey,
              name,
              level: 'special',
              geometry_quality: 'exact',
              geom_hash: dissolved.geom_hash,
              population: null,
              population_18: null,
              lean: null,
              lean_basis: null,
              field_meta: {},
            }),
          );
          return;
        }
      }
    }
    const geomRow = await input.fallbackRow(districtKey, viaRows);
    geometry.push(geomRow);
    districts.push(
      BDistrictSchema.parse({
        source_key: districtKey,
        jurisdiction_key: jurisdictionKey,
        name,
        level: 'special',
        geometry_quality: 'parent_fallback',
        geom_hash: geomRow.geom_hash,
        population: null,
        population_18: null,
        lean: null,
        lean_basis: null,
        field_meta: {},
      }),
    );
    for (const viaKey of viaKeys) {
      fallbacks.push(
        BDistrictFallbackSchema.parse({
          source_key: `${districtKey}|${viaKey}`,
          district_key: districtKey,
          via_district_key: viaKey,
        }),
      );
    }
  }

  function pushPartyJurisdiction(
    sourceKey: string,
    name: string,
    timezone: string | null = null,
  ): void {
    jurisdictions.push(
      BJurisdictionSchema.parse({
        source_key: sourceKey,
        kind: 'party',
        name,
        state,
        census_id: null,
        parent_key: null,
        population: null,
        website: null,
        timezone,
        budget_cents: null,
        budget_year: null,
        census_active: null,
        label_lng: null,
        label_lat: null,
        field_meta: {},
      }),
    );
  }

  // 1. State party unit (`party:<ST>:state:<party>`) with State Party Chair, statewide state
  //    committee body, and per-State-Senate-district (and where statutory, per-House-district)
  //    seat groups on dedicated `party:` district keys.
  if (stateDistrict !== undefined) {
    const stateGeom = input.geometry.get(stateDistrict.source_key);
    if (stateGeom === undefined) {
      throw new GeometryInputMissing(stateDistrict.source_key);
    }
    for (const party of input.committee.parties) {
      const pLabel = partyLabel(party);
      const jurisdictionKey = `party:${state}:state:${party}`;
      const jurisdictionName = `${stateName} ${pLabel} Party`;
      const statePartyDistrictKey = `parent_fallback:${jurisdictionKey}:all`;

      pushPartyJurisdiction(jurisdictionKey, jurisdictionName, null);
      await addPartyDistrict(
        statePartyDistrictKey,
        jurisdictionKey,
        jurisdictionName,
        [stateDistrict.source_key],
        [stateGeom],
        true,
      );

      // State Party Chair (1 seat).
      drafts.push(
        makePartyOfficeDraft({
          identityKey: 'state-party-chair',
          jurisdictionKey,
          jurisdictionName,
          districtKey: statePartyDistrictKey,
          officeTypeId: 'party-committee',
          title: `${jurisdictionName} Chair`,
          seats: 1,
          placeholder: true,
          termYears: spec.termYears,
          party,
          partySelection: 'party_meeting',
          countyGeoid: null,
          statewide: true,
          sourceUrl: spec.sourceUrl,
          quote: spec.quote,
          citation: spec.citation,
          checkedAt,
        }),
      );

      // Statewide / at-large State Party Committee Member (covers officers, caucus seats, DNC/RNC,
      // congressional-district seats, and non-SLDU state committee rosters).
      drafts.push(
        makePartyOfficeDraft({
          identityKey: 'state-committee-member',
          jurisdictionKey,
          jurisdictionName,
          districtKey: statePartyDistrictKey,
          officeTypeId: 'party-committee',
          title: `${jurisdictionName} ${spec.committeeTitle}`,
          seats: 1,
          placeholder: true,
          termYears: spec.termYears,
          party,
          partySelection: spec.selection,
          countyGeoid: null,
          statewide: true,
          sourceUrl: spec.sourceUrl,
          quote: spec.quote,
          citation: spec.citation,
          checkedAt,
        }),
      );

      if (spec.congressionalCommittee !== undefined) {
        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'congressional-executive-committee-member',
            jurisdictionKey,
            jurisdictionName,
            districtKey: statePartyDistrictKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} ${spec.congressionalCommittee.title}`,
            seats: 1,
            placeholder: true,
            termYears: spec.congressionalCommittee.termYears,
            party,
            partySelection: spec.congressionalCommittee.selection,
            countyGeoid: null,
            statewide: true,
            sourceUrl: spec.congressionalCommittee.sourceUrl,
            quote: spec.congressionalCommittee.quote,
            citation: spec.congressionalCommittee.citation,
            checkedAt,
          }),
        );
      }

      // Per-State-Senate-district seat groups on the state party unit (`party:<ST>:state:<party>`
      // with dedicated `parent_fallback:party:<ST>:state:<party>:sldu:<geoid>` districts).
      if (spec.slduSeats !== undefined) {
        const slduSpec = spec.slduSeats;
        for (const sldu of slduDistricts) {
          const slduGeom = input.geometry.get(sldu.source_key);
          if (slduGeom === undefined) {
            throw new GeometryInputMissing(sldu.source_key);
          }
          const slduGeoid = sldu.source_key.slice(SLDU_PREFIX.length);
          const distLabel = cleanLegislativeDistrictLabel('sldu', sldu.name, state);
          const seatDistrictKey = `parent_fallback:${jurisdictionKey}:sldu:${slduGeoid}`;
          await addPartyDistrict(
            seatDistrictKey,
            jurisdictionKey,
            `${jurisdictionName} — ${distLabel}`,
            [sldu.source_key],
            [slduGeom],
            true,
          );
          const titlePrefix = slduSpec.titlePrefix ?? spec.committeeTitle;
          drafts.push(
            makePartyOfficeDraft({
              identityKey: `state-committee-sldu-${slduGeoid}`,
              jurisdictionKey,
              jurisdictionName,
              districtKey: seatDistrictKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} ${titlePrefix}, ${distLabel}`,
              seats: slduSpec.seats,
              placeholder: slduSpec.placeholder,
              termYears: slduSpec.termYears,
              party,
              partySelection: slduSpec.selection,
              countyGeoid: null,
              statewide: false,
              sourceUrl: slduSpec.sourceUrl,
              quote: slduSpec.quote,
              citation: slduSpec.citation,
              checkedAt,
            }),
          );
        }
      }

      // Per-State-House-district seat groups on the state party unit (RI Representative District
      // Committees, WV Delegate Executive Committees, and CA Democratic ADEM Delegates + Executive
      // Board).
      if (spec.sldlCommittee !== undefined) {
        const sldlSpec = spec.sldlCommittee;
        for (const sldl of sldlDistricts) {
          const sldlGeom = input.geometry.get(sldl.source_key);
          if (sldlGeom === undefined) {
            throw new GeometryInputMissing(sldl.source_key);
          }
          const sldlGeoid = sldl.source_key.slice(SLDL_PREFIX.length);
          const distLabel = cleanLegislativeDistrictLabel('sldl', sldl.name, state);
          const seatDistrictKey = `parent_fallback:${jurisdictionKey}:sldl:${sldlGeoid}`;
          await addPartyDistrict(
            seatDistrictKey,
            jurisdictionKey,
            `${jurisdictionName} — ${distLabel}`,
            [sldl.source_key],
            [sldlGeom],
            true,
          );
          drafts.push(
            makePartyOfficeDraft({
              identityKey: `state-committee-sldl-${sldlGeoid}`,
              jurisdictionKey,
              jurisdictionName,
              districtKey: seatDistrictKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} ${sldlSpec.titlePrefix}, ${distLabel}`,
              seats: 1,
              placeholder: true,
              termYears: sldlSpec.termYears,
              party,
              partySelection: sldlSpec.selection,
              countyGeoid: null,
              statewide: false,
              sourceUrl: sldlSpec.sourceUrl,
              quote: sldlSpec.quote,
              citation: sldlSpec.citation,
              checkedAt,
            }),
          );
        }
      }

      if (state === 'AL' && party === 'democratic') {
        for (const sldl of sldlDistricts) {
          const sldlGeom = input.geometry.get(sldl.source_key);
          if (sldlGeom === undefined) {
            throw new GeometryInputMissing(sldl.source_key);
          }
          const sldlGeoid = sldl.source_key.slice(SLDL_PREFIX.length);
          const distLabel = cleanLegislativeDistrictLabel('sldl', sldl.name, state);
          const seatDistrictKey = `parent_fallback:${jurisdictionKey}:sldl:${sldlGeoid}`;
          await addPartyDistrict(
            seatDistrictKey,
            jurisdictionKey,
            `${jurisdictionName} — ${distLabel}`,
            [sldl.source_key],
            [sldlGeom],
            true,
          );
          drafts.push(
            makePartyOfficeDraft({
              identityKey: `state-committee-sldl-${sldlGeoid}`,
              jurisdictionKey,
              jurisdictionName,
              districtKey: seatDistrictKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} State Executive Committee Member, ${distLabel}`,
              seats: 2,
              placeholder: false,
              termYears: 4,
              party,
              partySelection: 'primary_ballot',
              countyGeoid: null,
              statewide: false,
              sourceUrl: AL_SDEC_SOURCE_URL,
              quote: AL_SDEC_QUOTE,
              citation: AL_SDEC_CITATION,
              checkedAt,
            }),
          );
        }
      }

      if (state === 'CA' && party === 'democratic') {
        for (const sldl of sldlDistricts) {
          const sldlGeom = input.geometry.get(sldl.source_key);
          if (sldlGeom === undefined) {
            throw new GeometryInputMissing(sldl.source_key);
          }
          const sldlGeoid = sldl.source_key.slice(SLDL_PREFIX.length);
          const distLabel = cleanLegislativeDistrictLabel('sldl', sldl.name, state);
          const seatDistrictKey = `parent_fallback:${jurisdictionKey}:sldl:${sldlGeoid}`;
          await addPartyDistrict(
            seatDistrictKey,
            jurisdictionKey,
            `${jurisdictionName} — ${distLabel}`,
            [sldl.source_key],
            [sldlGeom],
            true,
          );
          drafts.push(
            makePartyOfficeDraft({
              identityKey: `adem-delegate-${sldlGeoid}`,
              jurisdictionKey,
              jurisdictionName,
              districtKey: seatDistrictKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} Assembly District Delegate, ${distLabel}`,
              seats: 14,
              placeholder: false,
              termYears: 2,
              party,
              partySelection: 'party_meeting',
              countyGeoid: null,
              statewide: false,
              sourceUrl: CA_ADEM_SOURCE_URL,
              quote: CA_ADEM_QUOTE,
              citation: CA_ADEM_CITATION,
              checkedAt,
            }),
          );
          drafts.push(
            makePartyOfficeDraft({
              identityKey: `adem-executive-board-${sldlGeoid}`,
              jurisdictionKey,
              jurisdictionName,
              districtKey: seatDistrictKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} Executive Board Member, ${distLabel}`,
              seats: 1,
              placeholder: false,
              termYears: 2,
              party,
              partySelection: 'party_meeting',
              countyGeoid: null,
              statewide: false,
              sourceUrl: CA_ADEM_SOURCE_URL,
              quote: CA_ADEM_QUOTE,
              citation: CA_ADEM_CITATION,
              checkedAt,
            }),
          );
        }
      }
    }
  }

  // 2. Standalone State Senate district party units (`party:<ST>:sldu:<geoid>:<party>`) for
  //    Rhode Island and West Virginia statutory Senatorial District Committees — strictly separate
  //    from public State Senator seats.
  if (spec.standaloneSlduCommittee !== undefined && slduDistricts.length > 0) {
    const slduBody = spec.standaloneSlduCommittee;
    for (const sldu of slduDistricts) {
      const slduGeom = input.geometry.get(sldu.source_key);
      if (slduGeom === undefined) {
        throw new GeometryInputMissing(sldu.source_key);
      }
      const slduGeoid = sldu.source_key.slice(SLDU_PREFIX.length);
      const distLabel = cleanLegislativeDistrictLabel('sldu', sldu.name, state);
      for (const party of input.committee.parties) {
        const pLabel = partyLabel(party);
        const jurisdictionKey = `party:${state}:sldu:${slduGeoid}:${party}`;
        const jurisdictionName = `${stateName} ${distLabel} ${pLabel} ${slduBody.bodyName}`;
        const districtKey = `parent_fallback:${jurisdictionKey}:all`;

        pushPartyJurisdiction(jurisdictionKey, jurisdictionName, null);
        await addPartyDistrict(
          districtKey,
          jurisdictionKey,
          jurisdictionName,
          [sldu.source_key],
          [slduGeom],
          true,
        );

        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'sldu-committee-member',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} Member`,
            seats: 1,
            placeholder: true,
            termYears: slduBody.termYears,
            party,
            partySelection: slduBody.selection,
            countyGeoid: null,
            statewide: false,
            sourceUrl: slduBody.sourceUrl,
            quote: slduBody.quote,
            citation: slduBody.citation,
            checkedAt,
          }),
        );
        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'sldu-committee-chair',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} Chair`,
            seats: 1,
            placeholder: true,
            termYears: slduBody.termYears,
            party,
            partySelection: 'party_meeting',
            countyGeoid: null,
            statewide: false,
            sourceUrl: slduBody.sourceUrl,
            quote: slduBody.quote,
            citation: slduBody.citation,
            checkedAt,
          }),
        );
      }
    }
  }

  // 3. New Hampshire State Representative district convention delegate party units
  //    (`party:NH:sldl:<geoid>:<party>` for the 164 base districts plus
  //    `party:NH:sldl:floterial:<county>-<n>:<party>` for the 39 statutory floterial districts).
  if (state === 'NH' && sldlDistricts.length > 0) {
    const sldlByCode = new Map<string, BDistrict>();
    for (const sldl of sldlDistricts) {
      const code = sldl.source_key.slice(SLDL_PREFIX.length);
      sldlByCode.set(code, sldl);
      const parsed = parseNhBaseHouseDistrict(sldl.name);
      if (parsed === null) continue;
      const sldlGeom = input.geometry.get(sldl.source_key);
      if (sldlGeom === undefined) {
        throw new GeometryInputMissing(sldl.source_key);
      }
      for (const party of input.committee.parties) {
        const pLabel = partyLabel(party);
        const jurisdictionKey = `party:NH:sldl:${code}:${party}`;
        const jurisdictionName = `${parsed.county} District ${String(parsed.number)} ${pLabel} Party`;
        const districtKey = `parent_fallback:${jurisdictionKey}:all`;

        pushPartyJurisdiction(jurisdictionKey, jurisdictionName, 'America/New_York');
        await addPartyDistrict(
          districtKey,
          jurisdictionKey,
          jurisdictionName,
          [sldl.source_key],
          [sldlGeom],
          true,
        );

        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'state-convention-delegate',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} State Convention Delegate`,
            seats: 1,
            placeholder: true,
            termYears: 2,
            party,
            partySelection: 'primary_ballot',
            countyGeoid: null,
            statewide: false,
            sourceUrl: NH_DELEGATE_SOURCE_URL,
            quote: NH_DELEGATE_QUOTE,
            citation: NH_DELEGATE_CITATION,
            checkedAt,
          }),
        );
      }
    }

    for (const flot of NH_FLOTERIAL_DISTRICTS) {
      const present = flot.components
        .map((code) => sldlByCode.get(code))
        .filter((d): d is BDistrict => d !== undefined);
      if (present.length === 0) continue;
      const viaKeys = present.map((d) => d.source_key);
      const viaRows = viaKeys.map((key) => {
        const row = input.geometry.get(key);
        if (row === undefined) throw new GeometryInputMissing(key);
        return row;
      });
      for (const party of input.committee.parties) {
        const pLabel = partyLabel(party);
        const jurisdictionKey = `party:NH:sldl:floterial:${flot.slug}:${party}`;
        const jurisdictionName = `${flot.county} District ${String(flot.district)} ${pLabel} Party`;
        const districtKey = `parent_fallback:${jurisdictionKey}:all`;

        pushPartyJurisdiction(jurisdictionKey, jurisdictionName, 'America/New_York');
        await addPartyDistrict(
          districtKey,
          jurisdictionKey,
          jurisdictionName,
          viaKeys,
          viaRows,
          true,
        );

        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'state-convention-delegate',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} State Convention Delegate`,
            seats: flot.seats,
            placeholder: false,
            termYears: 2,
            party,
            partySelection: 'primary_ballot',
            countyGeoid: null,
            statewide: false,
            sourceUrl: NH_DELEGATE_SOURCE_URL,
            quote: NH_DELEGATE_QUOTE,
            citation: NH_DELEGATE_CITATION,
            checkedAt,
          }),
        );
      }
    }
  }

  // 4. Rhode Island town, city, and ward party committee units (`party:RI:muni:<pid>:<party>` and
  //    `party:RI:ward:<pid>:w<NN>:<party>`), matching R.I. Gen. Laws § 17-12-6.
  if (state === 'RI' && input.units !== undefined && input.units.length > 0) {
    const municipal = input.units
      .filter((u) => (u.kind === 'city' || u.kind === 'township') && u.censusActive !== false)
      .sort((a, b) => byteOrder(a.key, b.key));
    const seenStems = new Set<string>();
    for (const unit of municipal) {
      const stem = normalizedPlaceStem(unit.name);
      if (stem === '' || seenStems.has(stem)) continue;
      seenStems.add(stem);
      const pid = unitPid(unit);
      const baseName = stripMunicipalSuffix(unit.name);
      const { viaKeys, viaRows } = resolveViaGeometry(unit, input.geometry);
      const timezone =
        unit.timezone ??
        (unit.countyGeoid !== null ? (input.countyZone?.(unit.countyGeoid) ?? null) : null);

      const wards = RI_WARDED_CITIES[stem];
      const wardUnit = targetWardUnitGeoid({
        jurisdictionKind: unit.kind,
        countyGeoid: unit.countyGeoid,
        placeGeoid: unit.placeGeoid,
        ownDistrictKey: unit.ownDistrictKey,
      });
      const exactUnit = isExactUnitOutline(unit);
      if (wards !== undefined) {
        for (const wardLabel of wards) {
          const wardTag = wardKeyTag(wardLabel);
          const wardDistrict = resolveWardDistrictKey(
            input.ctx.districtKeys,
            wardUnit,
            'party-precinct-committee',
            kebab(`Ward ${wardLabel}`),
          );
          const wardGeom = wardDistrict !== null ? input.geometry.get(wardDistrict) : undefined;
          const hasWardOutline =
            wardDistrict !== null &&
            wardGeom !== undefined &&
            wardGeom.lookup_wkb !== null &&
            wardGeom.display_wkb !== null;
          for (const party of input.committee.parties) {
            const pLabel = partyLabel(party);
            const jurisdictionKey = `party:RI:ward:${pid}:${wardTag}:${party}`;
            const jurisdictionName = `${baseName} Ward ${wardLabel} ${pLabel} Ward Committee`;
            const districtKey = `parent_fallback:${jurisdictionKey}:all`;

            pushPartyJurisdiction(jurisdictionKey, jurisdictionName, timezone);
            await addPartyDistrict(
              districtKey,
              jurisdictionKey,
              jurisdictionName,
              hasWardOutline ? [wardDistrict] : viaKeys,
              hasWardOutline ? [wardGeom] : viaRows,
              hasWardOutline,
            );

            drafts.push(
              makePartyOfficeDraft({
                identityKey: 'ward-committee-member',
                jurisdictionKey,
                jurisdictionName,
                districtKey,
                officeTypeId: 'party-precinct-committee',
                title: `${jurisdictionName} Member`,
                seats: 1,
                placeholder: true,
                termYears: stem === 'providence' ? 4 : 2,
                party,
                partySelection: 'primary_ballot',
                countyGeoid: unit.countyGeoid,
                statewide: false,
                sourceUrl: RI_LOCAL_SOURCE_URL,
                quote: RI_LOCAL_QUOTE,
                citation: RI_LOCAL_CITATION,
                checkedAt,
              }),
            );
            drafts.push(
              makePartyOfficeDraft({
                identityKey: 'ward-committee-chair',
                jurisdictionKey,
                jurisdictionName,
                districtKey,
                officeTypeId: 'party-committee',
                title: `${jurisdictionName} Chair`,
                seats: 1,
                placeholder: true,
                termYears: stem === 'providence' ? 4 : 2,
                party,
                partySelection: 'party_meeting',
                countyGeoid: unit.countyGeoid,
                statewide: false,
                sourceUrl: RI_LOCAL_SOURCE_URL,
                quote: RI_LOCAL_QUOTE,
                citation: RI_LOCAL_CITATION,
                checkedAt,
              }),
            );
          }
        }
        // Statutory city committee chair body for warded RI cities.
        for (const party of input.committee.parties) {
          const pLabel = partyLabel(party);
          const jurisdictionKey = `party:RI:muni:${pid}:${party}`;
          const jurisdictionName = `${baseName} ${pLabel} City Committee`;
          const districtKey = `parent_fallback:${jurisdictionKey}:all`;

          pushPartyJurisdiction(jurisdictionKey, jurisdictionName, timezone);
          await addPartyDistrict(
            districtKey,
            jurisdictionKey,
            jurisdictionName,
            viaKeys,
            viaRows,
            exactUnit,
          );

          drafts.push(
            makePartyOfficeDraft({
              identityKey: 'city-committee-chair',
              jurisdictionKey,
              jurisdictionName,
              districtKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} Chair`,
              seats: 1,
              placeholder: true,
              termYears: 2,
              party,
              partySelection: 'party_meeting',
              countyGeoid: unit.countyGeoid,
              statewide: false,
              sourceUrl: RI_LOCAL_SOURCE_URL,
              quote: RI_LOCAL_QUOTE,
              citation: RI_LOCAL_CITATION,
              checkedAt,
            }),
          );
        }
        continue;
      }

      for (const party of input.committee.parties) {
        const pLabel = partyLabel(party);
        const bodyKind = unit.kind === 'city' ? 'City Committee' : 'Town Committee';
        const jurisdictionKey = `party:RI:muni:${pid}:${party}`;
        const jurisdictionName = `${baseName} ${pLabel} ${bodyKind}`;
        const districtKey = `parent_fallback:${jurisdictionKey}:all`;

        pushPartyJurisdiction(jurisdictionKey, jurisdictionName, timezone);
        await addPartyDistrict(
          districtKey,
          jurisdictionKey,
          jurisdictionName,
          viaKeys,
          viaRows,
          exactUnit,
        );

        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'municipal-committee-member',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-precinct-committee',
            title: `${jurisdictionName} Member`,
            seats: 1,
            placeholder: true,
            termYears: 2,
            party,
            partySelection: 'primary_ballot',
            countyGeoid: unit.countyGeoid,
            statewide: false,
            sourceUrl: RI_LOCAL_SOURCE_URL,
            quote: RI_LOCAL_QUOTE,
            citation: RI_LOCAL_CITATION,
            checkedAt,
          }),
        );
        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'municipal-committee-chair',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} Chair`,
            seats: 1,
            placeholder: true,
            termYears: 2,
            party,
            partySelection: 'party_meeting',
            countyGeoid: unit.countyGeoid,
            statewide: false,
            sourceUrl: RI_LOCAL_SOURCE_URL,
            quote: RI_LOCAL_QUOTE,
            citation: RI_LOCAL_CITATION,
            checkedAt,
          }),
        );
      }
    }
  }

  // 5. New Jersey:
  //    (a) County-scoped State Committee Member office on each existing county party jurisdiction
  //        (`party:NJ:<geoid>:<party>`), matching N.J.S.A. 19:5-4b and county-grouped state rosters.
  //    (b) Municipal party committee units (`party:NJ:muni:<pid>:<party>`) for municipal chairs
  //        and committee officers under N.J.S.A. 19:5-2.
  if (state === 'NJ') {
    const counties = input.districts
      .filter((d) => d.source_key.startsWith(COUNTY_PREFIX))
      .sort((a, b) => byteOrder(a.source_key, b.source_key));
    for (const county of counties) {
      const geoid = county.source_key.slice(COUNTY_PREFIX.length);
      for (const party of input.committee.parties) {
        const jurisdictionKey = `party:NJ:${geoid}:${party}`;
        const jurisdictionName = `${county.name} ${partyLabel(party)} Party`;
        const districtKey = `county_approx:${jurisdictionKey}`;
        drafts.push(
          makePartyOfficeDraft({
            identityKey: 'county-state-committee-member',
            jurisdictionKey,
            jurisdictionName,
            districtKey,
            officeTypeId: 'party-committee',
            title: `${jurisdictionName} State Committee Member`,
            seats: 1,
            placeholder: true,
            termYears: 4,
            party,
            partySelection: 'party_meeting',
            countyGeoid: geoid,
            statewide: false,
            sourceUrl: spec.sourceUrl,
            quote: spec.quote,
            citation: spec.citation,
            checkedAt,
          }),
        );
      }
    }

    if (input.units !== undefined && input.units.length > 0) {
      const municipal = input.units
        .filter((u) => (u.kind === 'city' || u.kind === 'township') && u.censusActive !== false)
        .sort((a, b) => byteOrder(a.key, b.key));
      for (const unit of municipal) {
        const pid = unitPid(unit);
        const baseName = unit.name.trim();
        const { viaKeys, viaRows } = resolveViaGeometry(unit, input.geometry);
        const timezone =
          unit.timezone ??
          (unit.countyGeoid !== null ? (input.countyZone?.(unit.countyGeoid) ?? null) : null);

        for (const party of input.committee.parties) {
          const pLabel = partyLabel(party);
          const jurisdictionKey = `party:NJ:muni:${pid}:${party}`;
          const jurisdictionName = `${baseName} ${pLabel} Municipal Committee`;
          const districtKey = `parent_fallback:${jurisdictionKey}:all`;

          pushPartyJurisdiction(jurisdictionKey, jurisdictionName, timezone);
          await addPartyDistrict(
            districtKey,
            jurisdictionKey,
            jurisdictionName,
            viaKeys,
            viaRows,
            isExactUnitOutline(unit),
          );

          drafts.push(
            makePartyOfficeDraft({
              identityKey: 'municipal-committee-chair',
              jurisdictionKey,
              jurisdictionName,
              districtKey,
              officeTypeId: 'party-committee',
              title: `${jurisdictionName} Chair`,
              seats: 1,
              placeholder: true,
              termYears: null,
              party,
              partySelection: 'party_meeting',
              countyGeoid: unit.countyGeoid,
              statewide: false,
              sourceUrl: NJ_MUNI_SOURCE_URL,
              quote: NJ_MUNI_QUOTE,
              citation: NJ_MUNI_CITATION,
              checkedAt,
            }),
          );
          drafts.push(
            makePartyOfficeDraft({
              identityKey: 'municipal-committee-member',
              jurisdictionKey,
              jurisdictionName,
              districtKey,
              officeTypeId: 'party-precinct-committee',
              title: `${jurisdictionName} Member`,
              seats: 1,
              placeholder: true,
              termYears: null,
              party,
              partySelection: 'party_meeting',
              countyGeoid: unit.countyGeoid,
              statewide: false,
              sourceUrl: NJ_MUNI_SOURCE_URL,
              quote: NJ_MUNI_QUOTE,
              citation: NJ_MUNI_CITATION,
              checkedAt,
            }),
          );
        }
      }
    }
  }

  return { jurisdictions, districts, fallbacks, geometry, drafts };
}
