// Status and party of the FEC all-candidates file (PIPE-adapter-fec). The file has no status column:
// a row means a campaign committee is registered (R-002). Its party column holds the FEC's party codes.
import { PRESENCE_STATUS } from '../../status-map.ts';

/** Every row's status: a registered campaign committee, never a filing for office (R-002). */
export const FEC_STATUS = PRESENCE_STATUS.FEC;

/**
 * The FEC's party codes (https://www.fec.gov/campaign-finance-data/party-code-descriptions/, read on
 * 2026-12-04) to party keys: a code whose description means none, unknown, other, no party or a
 * write-in is null; every other code is normaliseParty of its description, without the page's
 * "(Also see ...)" and "(Commonly used ...)" notes, written out as its result.
 */
export const FEC_PARTY_CODES: Readonly<Record<string, string | null>> = Object.freeze({
  ACE: 'ace', // Ace Party
  AKI: 'alaskan_independence', // Alaskan Independence Party
  AIC: 'american_independent_conservative', // American Independent Conservative
  AIP: 'american_independent', // American Independent Party
  AMP: 'american', // American Party
  APF: 'american_people_s_freedom', // American People's Freedom Party
  AE: 'americans_elect', // Americans Elect
  CIT: 'citizens', // Citizens' Party
  CMD: 'commandments', // Commandments Party
  CMP: 'commonwealth_party_of_the_u_s', // Commonwealth Party of the U.S.
  COM: 'communist', // Communist Party
  CNC: 'concerned_citizens_party_of_connecticut', // Concerned Citizens Party Of Connecticut
  CRV: 'conservative', // Conservative Party
  CON: 'constitution', // Constitution Party
  CST: 'constitutional', // Constitutional
  COU: 'country', // Country
  DCG: 'd_c_statehood_green', // D.C. Statehood Green Party
  DNL: 'democratic_nonpartisan_league', // Democratic -Nonpartisan League
  DEM: 'democratic', // Democratic Party
  'D/C': 'democratic_conservative', // Democratic/Conservative
  DFL: 'democratic_farmer_labor', // Democratic-Farmer-Labor
  DGR: 'desert_green', // Desert Green Party
  FED: 'federalist', // Federalist
  FLP: 'freedom_labor', // Freedom Labor Party
  FRE: 'freedom', // Freedom Party
  GWP: 'george_wallace', // George Wallace Party
  GRT: 'grassroots', // Grassroots
  GRE: 'green', // Green Party
  GR: 'green_rainbow', // Green-Rainbow
  HRP: 'human_rights', // Human Rights Party
  IDP: 'independence', // Independence Party
  IND: 'independent', // Independent
  IAP: 'independent_american', // Independent American Party
  ICD: 'independent_conservative_democratic', // Independent Conservative Democratic
  IGR: 'independent_green', // Independent Green
  IP: 'independent', // Independent Party
  IDE: 'independent_party_of_delaware', // Independent Party of Delaware
  IGD: 'industrial_government', // Industrial Government Party
  JCN: 'jewish_christian_national', // Jewish/Christian National
  JUS: 'justice', // Justice Party
  LRU: 'la_raza_unida', // La Raza Unida (Also see RUP)
  LBR: 'labor', // Labor Party (Also see LAB)
  LFT: 'less_federal_taxes', // Less Federal Taxes
  LBL: 'liberal', // Liberal Party
  LIB: 'libertarian', // Libertarian Party
  LBU: 'liberty_union', // Liberty Union Party
  MTP: 'mountain', // Mountain Party
  NDP: 'national_democratic', // National Democratic Party
  NLP: 'natural_law', // Natural Law Party
  NA: 'new_alliance', // New Alliance
  NJC: 'new_jersey_conservative', // New Jersey Conservative Party
  NPP: 'new_progressive', // New Progressive Party
  NPA: null, // No Party Affiliation
  NOP: 'independent', // No Party Preference (Commonly used in CA & WA): the parties register's alias
  NNE: null, // None
  N: null, // Nonpartisan
  NON: null, // Non-Party
  OE: 'one_earth', // One Earth Party
  OTH: null, // Other
  PG: 'pacific_green', // Pacific Green
  PSL: 'party_for_socialism_and_liberation', // Party for Socialism and Liberation
  PAF: 'peace_and_freedom', // Peace And Freedom (Also see PFP)
  PFP: 'peace_and_freedom', // Peace And Freedom Party (Also see PAF)
  PFD: 'peace_freedom', // Peace Freedom Party
  POP: 'people_over_politics', // People Over Politics
  PPY: 'people_s', // People's Party
  PCH: 'personal_choice', // Personal Choice Party
  PPD: 'popular_democratic', // Popular Democratic Party
  PRO: 'progressive', // Progressive Party
  NAP: 'prohibition', // Prohibition Party
  PRI: 'puerto_rican_independence', // Puerto Rican Independence Party
  RUP: 'raza_unida', // Raza Unida Party (Also see LRU)
  REF: 'reform', // Reform Party
  REP: 'republican', // Republican Party
  RES: 'resource', // Resource Party
  RTL: 'right_to_life', // Right To Life
  SEP: 'socialist_equality', // Socialist Equality Party
  SLP: 'socialist_labor', // Socialist Labor Party
  SUS: 'socialist', // Socialist Party
  SOC: 'socialist_party_u_s_a', // Socialist Party U.S.A.
  SWP: 'socialist_workers', // Socialist Workers Party
  TX: 'taxpayers', // Taxpayers
  TWR: 'taxpayers_without_representation', // Taxpayers Without Representation
  TEA: 'tea', // Tea Party
  THD: 'theo_democratic', // Theo-Democratic
  LAB: 'u_s_labor', // U.S. Labor Party (Also see LBR)
  USP: 'u_s_people_s', // U.S. People's Party
  UST: 'u_s_taxpayers', // U.S. Taxpayers Party
  UN: 'independent', // Unaffiliated: the parties register's alias
  UC: 'united_citizen', // United Citizen
  UNI: 'united', // United Party
  UNK: null, // Unknown
  VET: 'veterans', // Veterans Party
  WTP: 'we_the_people', // We the People
  W: null, // Write-In: names no party
});

/** The party key of a code as written; null for a code the list does not hold, which names no known party. */
export function fecParty(code: string): string | null {
  const trimmed = code.trim();
  return Object.hasOwn(FEC_PARTY_CODES, trimmed) ? (FEC_PARTY_CODES[trimmed] ?? null) : null;
}
