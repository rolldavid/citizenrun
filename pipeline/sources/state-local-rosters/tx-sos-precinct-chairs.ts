// Texas Secretary of State County and Precinct Chairs Report
// (https://emr.sos.texas.gov/cpc-filings/cpc-contact-report.aspx).
//
// Statutory basis: Tex. Elec. Code §§ 172.118(a), (c), (d), 171.022(a)(2), 171.024(e).
// Party posts only — never placed on public offices or county stand-in forms.
// Scoped strictly to the 151 counties in the reviewed 2026 primary precinct map (`texasCounties`).
// Never combined with a county party roster for the same county and party so two spellings of one
// person ("Bob" vs "Robert") on a one-seat precinct office never collide and empty the seat.
import { nameKey } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { load } from 'cheerio';
import type { CheerioAPI } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';
import type { OfficeRefRow } from '../../stages/shared/office-ref.ts';
import { TX_PRECINCT_CODE_RE, texasCounties, texasKey } from '../tx-precincts.ts';
import { TX_COUNTY_PARTY_CONFIGS, cleanChairIdentity } from './tx-county-party.ts';
import { TX_PARTY_BATCH3_CONFIGS } from './tx-party-batch3.ts';
import { TX_PARTY_BATCH4_CONFIGS } from './tx-party-batch4.ts';
import { TX_PARTY_BATCH5_CONFIGS } from './tx-party-batch5.ts';
import { TX_PARTY_BATCH6_CONFIGS } from './tx-party-batch6.ts';
import { TX_WILLIAMSON_DEMOCRATIC_CHAIRS } from './tx-party-batch7.ts';
import { txChairs } from './tx-precinct-scope.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  failureOf,
  readFailure,
  rowCarriesContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, HolderName } from './types.ts';

export const SOURCE_IDS = ['tx-sos-precinct-chairs', 'tx-sos-republican-county-chairs'] as const;

export const TX_SOS_CPC_URL = 'https://emr.sos.texas.gov/cpc-filings/cpc-contact-report.aspx';
export const TX_SOS_CPC_HOST = 'emr.sos.texas.gov';
export const TX_SOS_CPC_QUOTE_PREFIX = 'Texas Secretary of State County and Precinct Chairs Report';
/** Floor below which the statewide precinct chair table is treated as truncated (`format`). */
export const TX_SOS_CPC_MIN_TOTAL_ROWS = 5000;
/** Floor below which the statewide county chair table (508 county-party rows) is treated as truncated (`format`). */
export const TX_SOS_CC_MIN_TOTAL_ROWS = 400;

export const TX_SOS_PRECINCT_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'TX',
  name: TX_SOS_CPC_QUOTE_PREFIX,
  publisher: 'Texas Secretary of State',
  url: TX_SOS_CPC_URL,
  hosts: [TX_SOS_CPC_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.texas.gov/policies/disclaimer',
    sentence: 'The site disclaimer states no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'seat', 'officeTitle'],
  notes:
    'Reads the statewide precinct chairs table (grdPC) via one ASP.NET WebForms POST (rblParty=0, btnPC=+) for the 180 counties in the reviewed November 2026 general precinct map. Keeps only County, Party, Precinct #, and Chair Name (zero PII); accepts numeric, alphanumeric, and hyphenated precinct codes; drops TEST, STATE PARTY, blank-party, and conflicting duplicate rows; leaves any single unmatched precinct blank; never combined with a county party directory for the same county and party.',
};

export const TX_SOS_REPUBLICAN_COUNTY_CHAIRS: DirectorySource = {
  key: SOURCE_IDS[1],
  state: 'TX',
  name: TX_SOS_CPC_QUOTE_PREFIX + ' (Republican County Chairs)',
  publisher: 'Texas Secretary of State',
  url: TX_SOS_CPC_URL,
  hosts: [TX_SOS_CPC_HOST],
  form: 'html',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://www.sos.texas.gov/policies/disclaimer',
    sentence: 'The site disclaimer states no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['holder', 'party', 'officeTitle'],
  notes:
    'Reads the statewide county chairs table (grdCC) via one ASP.NET WebForms POST (rblParty=0, btnCC=+) and extracts Republican county chairs across all 254 Texas counties (Democratic county chairs are read separately from tx-democratic-county-chairs). Keeps only County, Party, and Chair Name (zero PII); drops TEST, STATE PARTY, blank-party, VACANT, and conflicting duplicate rows.',
};

const ROLE_PREFIX = 'Precinct Chair, Precinct ';
const COUNTY_CHAIR_ROLE = 'County Chair';
const SEP = ' … ';

/** All 254 Texas counties mapped to canonical TIGER county names. */
export const TX_ALL_COUNTIES: readonly (readonly [string, string])[] = [
  ['48001', 'Anderson'],
  ['48003', 'Andrews'],
  ['48005', 'Angelina'],
  ['48007', 'Aransas'],
  ['48009', 'Archer'],
  ['48011', 'Armstrong'],
  ['48013', 'Atascosa'],
  ['48015', 'Austin'],
  ['48017', 'Bailey'],
  ['48019', 'Bandera'],
  ['48021', 'Bastrop'],
  ['48023', 'Baylor'],
  ['48025', 'Bee'],
  ['48027', 'Bell'],
  ['48029', 'Bexar'],
  ['48031', 'Blanco'],
  ['48033', 'Borden'],
  ['48035', 'Bosque'],
  ['48037', 'Bowie'],
  ['48039', 'Brazoria'],
  ['48041', 'Brazos'],
  ['48043', 'Brewster'],
  ['48045', 'Briscoe'],
  ['48047', 'Brooks'],
  ['48049', 'Brown'],
  ['48051', 'Burleson'],
  ['48053', 'Burnet'],
  ['48055', 'Caldwell'],
  ['48057', 'Calhoun'],
  ['48059', 'Callahan'],
  ['48061', 'Cameron'],
  ['48063', 'Camp'],
  ['48065', 'Carson'],
  ['48067', 'Cass'],
  ['48069', 'Castro'],
  ['48071', 'Chambers'],
  ['48073', 'Cherokee'],
  ['48075', 'Childress'],
  ['48077', 'Clay'],
  ['48079', 'Cochran'],
  ['48081', 'Coke'],
  ['48083', 'Coleman'],
  ['48085', 'Collin'],
  ['48087', 'Collingsworth'],
  ['48089', 'Colorado'],
  ['48091', 'Comal'],
  ['48093', 'Comanche'],
  ['48095', 'Concho'],
  ['48097', 'Cooke'],
  ['48099', 'Coryell'],
  ['48101', 'Cottle'],
  ['48103', 'Crane'],
  ['48105', 'Crockett'],
  ['48107', 'Crosby'],
  ['48109', 'Culberson'],
  ['48111', 'Dallam'],
  ['48113', 'Dallas'],
  ['48115', 'Dawson'],
  ['48117', 'Deaf Smith'],
  ['48119', 'Delta'],
  ['48121', 'Denton'],
  ['48123', 'DeWitt'],
  ['48125', 'Dickens'],
  ['48127', 'Dimmit'],
  ['48129', 'Donley'],
  ['48131', 'Duval'],
  ['48133', 'Eastland'],
  ['48135', 'Ector'],
  ['48137', 'Edwards'],
  ['48139', 'Ellis'],
  ['48141', 'El Paso'],
  ['48143', 'Erath'],
  ['48145', 'Falls'],
  ['48147', 'Fannin'],
  ['48149', 'Fayette'],
  ['48151', 'Fisher'],
  ['48153', 'Floyd'],
  ['48155', 'Foard'],
  ['48157', 'Fort Bend'],
  ['48159', 'Franklin'],
  ['48161', 'Freestone'],
  ['48163', 'Frio'],
  ['48165', 'Gaines'],
  ['48167', 'Galveston'],
  ['48169', 'Garza'],
  ['48171', 'Gillespie'],
  ['48173', 'Glasscock'],
  ['48175', 'Goliad'],
  ['48177', 'Gonzales'],
  ['48179', 'Gray'],
  ['48181', 'Grayson'],
  ['48183', 'Gregg'],
  ['48185', 'Grimes'],
  ['48187', 'Guadalupe'],
  ['48189', 'Hale'],
  ['48191', 'Hall'],
  ['48193', 'Hamilton'],
  ['48195', 'Hansford'],
  ['48197', 'Hardeman'],
  ['48199', 'Hardin'],
  ['48201', 'Harris'],
  ['48203', 'Harrison'],
  ['48205', 'Hartley'],
  ['48207', 'Haskell'],
  ['48209', 'Hays'],
  ['48211', 'Hemphill'],
  ['48213', 'Henderson'],
  ['48215', 'Hidalgo'],
  ['48217', 'Hill'],
  ['48219', 'Hockley'],
  ['48221', 'Hood'],
  ['48223', 'Hopkins'],
  ['48225', 'Houston'],
  ['48227', 'Howard'],
  ['48229', 'Hudspeth'],
  ['48231', 'Hunt'],
  ['48233', 'Hutchinson'],
  ['48235', 'Irion'],
  ['48237', 'Jack'],
  ['48239', 'Jackson'],
  ['48241', 'Jasper'],
  ['48243', 'Jeff Davis'],
  ['48245', 'Jefferson'],
  ['48247', 'Jim Hogg'],
  ['48249', 'Jim Wells'],
  ['48251', 'Johnson'],
  ['48253', 'Jones'],
  ['48255', 'Karnes'],
  ['48257', 'Kaufman'],
  ['48259', 'Kendall'],
  ['48261', 'Kenedy'],
  ['48263', 'Kent'],
  ['48265', 'Kerr'],
  ['48267', 'Kimble'],
  ['48269', 'King'],
  ['48271', 'Kinney'],
  ['48273', 'Kleberg'],
  ['48275', 'Knox'],
  ['48277', 'Lamar'],
  ['48279', 'Lamb'],
  ['48281', 'Lampasas'],
  ['48283', 'La Salle'],
  ['48285', 'Lavaca'],
  ['48287', 'Lee'],
  ['48289', 'Leon'],
  ['48291', 'Liberty'],
  ['48293', 'Limestone'],
  ['48295', 'Lipscomb'],
  ['48297', 'Live Oak'],
  ['48299', 'Llano'],
  ['48301', 'Loving'],
  ['48303', 'Lubbock'],
  ['48305', 'Lynn'],
  ['48307', 'McCulloch'],
  ['48309', 'McLennan'],
  ['48311', 'McMullen'],
  ['48313', 'Madison'],
  ['48315', 'Marion'],
  ['48317', 'Martin'],
  ['48319', 'Mason'],
  ['48321', 'Matagorda'],
  ['48323', 'Maverick'],
  ['48325', 'Medina'],
  ['48327', 'Menard'],
  ['48329', 'Midland'],
  ['48331', 'Milam'],
  ['48333', 'Mills'],
  ['48335', 'Mitchell'],
  ['48337', 'Montague'],
  ['48339', 'Montgomery'],
  ['48341', 'Moore'],
  ['48343', 'Morris'],
  ['48345', 'Motley'],
  ['48347', 'Nacogdoches'],
  ['48349', 'Navarro'],
  ['48351', 'Newton'],
  ['48353', 'Nolan'],
  ['48355', 'Nueces'],
  ['48357', 'Ochiltree'],
  ['48359', 'Oldham'],
  ['48361', 'Orange'],
  ['48363', 'Palo Pinto'],
  ['48365', 'Panola'],
  ['48367', 'Parker'],
  ['48369', 'Parmer'],
  ['48371', 'Pecos'],
  ['48373', 'Polk'],
  ['48375', 'Potter'],
  ['48377', 'Presidio'],
  ['48379', 'Rains'],
  ['48381', 'Randall'],
  ['48383', 'Reagan'],
  ['48385', 'Real'],
  ['48387', 'Red River'],
  ['48389', 'Reeves'],
  ['48391', 'Refugio'],
  ['48393', 'Roberts'],
  ['48395', 'Robertson'],
  ['48397', 'Rockwall'],
  ['48399', 'Runnels'],
  ['48401', 'Rusk'],
  ['48403', 'Sabine'],
  ['48405', 'San Augustine'],
  ['48407', 'San Jacinto'],
  ['48409', 'San Patricio'],
  ['48411', 'San Saba'],
  ['48413', 'Schleicher'],
  ['48415', 'Scurry'],
  ['48417', 'Shackelford'],
  ['48419', 'Shelby'],
  ['48421', 'Sherman'],
  ['48423', 'Smith'],
  ['48425', 'Somervell'],
  ['48427', 'Starr'],
  ['48429', 'Stephens'],
  ['48431', 'Sterling'],
  ['48433', 'Stonewall'],
  ['48435', 'Sutton'],
  ['48437', 'Swisher'],
  ['48439', 'Tarrant'],
  ['48441', 'Taylor'],
  ['48443', 'Terrell'],
  ['48445', 'Terry'],
  ['48447', 'Throckmorton'],
  ['48449', 'Titus'],
  ['48451', 'Tom Green'],
  ['48453', 'Travis'],
  ['48455', 'Trinity'],
  ['48457', 'Tyler'],
  ['48459', 'Upshur'],
  ['48461', 'Upton'],
  ['48463', 'Uvalde'],
  ['48465', 'Val Verde'],
  ['48467', 'Van Zandt'],
  ['48469', 'Victoria'],
  ['48471', 'Walker'],
  ['48473', 'Waller'],
  ['48475', 'Ward'],
  ['48477', 'Washington'],
  ['48479', 'Webb'],
  ['48481', 'Wharton'],
  ['48483', 'Wheeler'],
  ['48485', 'Wichita'],
  ['48487', 'Wilbarger'],
  ['48489', 'Willacy'],
  ['48491', 'Williamson'],
  ['48493', 'Wilson'],
  ['48495', 'Winkler'],
  ['48497', 'Wise'],
  ['48499', 'Wood'],
  ['48501', 'Yoakum'],
  ['48503', 'Young'],
  ['48505', 'Zapata'],
  ['48507', 'Zavala'],
] as const;

/** All 180 Texas counties in `texasCounties` mapped to canonical TIGER county names. */
export const TX_LOADED_COUNTIES: readonly (readonly [string, string])[] = TX_ALL_COUNTIES.filter(
  ([fips]) => texasCounties.has(fips),
);

export type TxLoadedCounty = {
  readonly fips: string;
  readonly name: string;
};

type TxPartyKey = 'democratic' | 'republican';

const PARTY_LABELS: Readonly<Record<TxPartyKey, 'Democratic' | 'Republican'>> = {
  democratic: 'Democratic',
  republican: 'Republican',
};

function countyFold(raw: string): string {
  return words(raw)
    .replace(/\s+county$/iu, '')
    .toLowerCase()
    .replace(/[^a-z]/gu, '');
}

const allByFold: ReadonlyMap<string, TxLoadedCounty> = new Map(
  TX_ALL_COUNTIES.map(([fips, name]) => [countyFold(name), { fips, name }]),
);

const allRepByUnitName: ReadonlyMap<string, TxLoadedCounty> = new Map(
  TX_ALL_COUNTIES.map(([fips, name]) => [`${name} County Republican Party`, { fips, name }]),
);

const loadedByFold: ReadonlyMap<string, TxLoadedCounty> = new Map(
  TX_LOADED_COUNTIES.map(([fips, name]) => [countyFold(name), { fips, name }]),
);

const loadedByUnitName: ReadonlyMap<string, { readonly fips: string; readonly party: TxPartyKey }> =
  new Map(
    TX_LOADED_COUNTIES.flatMap(
      ([fips, name]): readonly (readonly [
        string,
        { readonly fips: string; readonly party: TxPartyKey },
      ])[] => [
        [`${name} County Democratic Party`, { fips, party: 'democratic' }],
        [`${name} County Republican Party`, { fips, party: 'republican' }],
      ],
    ),
  );

/** Resolves a county label from the SOS report to any of Texas's 254 counties; drops TEST/STATE PARTY. */
export function lookupTxCounty(raw: string): TxLoadedCounty | null {
  const cleaned = words(raw);
  if (!cleaned || /^(?:test|state\s*party|all|none)$/iu.test(cleaned)) return null;
  return allByFold.get(countyFold(cleaned)) ?? null;
}

/** Resolves a county label from the SOS report to one of the 180 loaded Texas counties; else null. */
export function lookupTxLoadedCounty(raw: string): TxLoadedCounty | null {
  const cleaned = words(raw);
  if (!cleaned || /^(?:test|state\s*party|all|none)$/iu.test(cleaned)) return null;
  const hit = loadedByFold.get(countyFold(cleaned));
  return hit && texasCounties.has(hit.fips) ? hit : null;
}

/** Valid term window for the 2026–2028 Texas precinct chair cycle. */
export function txSosPrecinctPeriod(day: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(day) && day >= '2026-12-22' && day < '2028-07-01';
}

function parseParty(raw: string): TxPartyKey | null {
  const cleaned = words(raw).toLowerCase();
  if (cleaned === 'democratic' || cleaned === 'democrat' || cleaned === 'dem' || cleaned === 'd') {
    return 'democratic';
  }
  if (cleaned === 'republican' || cleaned === 'rep' || cleaned === 'r') {
    return 'republican';
  }
  return null;
}

/**
 * Extracts a canonical four-character precinct code from an SOS precinct label, supporting plain
 * numeric (`1` -> `0001`), alphanumeric (`1A` -> `001A`, `214B` -> `214B`, `1SW` -> `01SW`,
 * `2GBN` -> `2GBN`), and hyphenated (`1-1` -> `01-1`) labels while keeping letter suffixes intact
 * so `1A` never collapses onto `0001`. Requires any embedded `_DEM`/`_REP` suffix to match `party`.
 */
export function normalizeTxSosPrecinctCode(raw: string, party: TxPartyKey): string | null {
  let text = words(raw).replaceAll('\u00a0', ' ');
  if (!text) return null;

  const ballotMatch =
    /^(?:PRECINCT\s+CHAIR\s+FOR\s+)?PCHR(?:_P)?\s*_?\s*([A-Za-z0-9 .-]+?)_(DEM|REP)$/iu.exec(text);
  if (ballotMatch?.[1] && ballotMatch[2]) {
    const suffixParty = ballotMatch[2].toUpperCase() === 'DEM' ? 'democratic' : 'republican';
    if (suffixParty !== party) return null;
    text = words(ballotMatch[1]);
  } else {
    text = words(
      text
        .replace(/^PRECINCT\s+CHAIR\s+FOR\s+/iu, '')
        .replace(/^(?:PRECINCT|PCT\.?)\s*#?\s*/iu, '')
        .replace(/^#\s*/u, ''),
    );
  }

  const upper = text.toUpperCase();
  const hyphenMatch = /^0*([1-9]\d?)-([0-9A-Z])$/u.exec(upper);
  if (hyphenMatch?.[1] && hyphenMatch[2]) {
    const code = `${hyphenMatch[1].padStart(2, '0')}-${hyphenMatch[2]}`;
    return TX_PRECINCT_CODE_RE.test(code) ? code : null;
  }

  if (/^0*[1-9]\d{0,3}$/u.test(upper)) {
    const stripped = upper.replace(/^0+/u, '');
    return stripped.length > 0 && stripped.length <= 4 ? stripped.padStart(4, '0') : null;
  }

  // Alphanumeric label (e.g. `1A` -> `001A`, `01SW` -> `01SW`, `2GBN` -> `2GBN`).
  // Require at least one digit and one letter in the unpadded core so `000A` and `ABCD` fail.
  if (/^0*[1-9A-Z][0-9A-Z]{0,3}$/u.test(upper)) {
    const stripped = upper.replace(/^0+/u, '');
    if (
      stripped.length > 0 &&
      stripped.length <= 4 &&
      /[0-9]/u.test(stripped) &&
      /[A-Z]/u.test(stripped)
    ) {
      const code = stripped.padStart(4, '0');
      return TX_PRECINCT_CODE_RE.test(code) ? code : null;
    }
  }
  return null;
}

function cleanSosChairName(raw: string): HolderName | null {
  const normalized = words(
    raw
      .replaceAll('\u00a0', ' ')
      .replace(/[‘’]/gu, "'")
      .replace(/[“”]/gu, '"')
      .replace(/\.\s+(Jr\.?|Sr\.?)$/u, ', $1'),
  );
  return cleanChairIdentity(normalized);
}

function personId(holder: HolderName): string {
  return (
    nameKey(holder.first, holder.last) ??
    holder.full
      .normalize('NFKC')
      .toLowerCase()
      .replace(/[^\p{L}]/gu, '')
  );
}

function isChallengePage($: CheerioAPI): boolean {
  const title = words($('title').text()).toLowerCase();
  if (title === 'just a moment...' || title.includes('attention required')) return true;
  if ($('#challenge-error-text').length > 0) return true;
  if ($('script[src*="challenges.cloudflare.com"]').length > 0) return true;
  if ($('input[type="password"]').length > 0) return true;
  return false;
}

export type TxSosCpcForm = {
  readonly action: string;
  readonly body: string;
};

export type TxSosCpcButton = 'btnPC' | 'btnCC';

/**
 * Extracts the ASP.NET WebForms postback fields for either the statewide precinct chairs table
 * (`btnPC=+` -> `grdPC`) or the statewide county chairs table (`btnCC=+` -> `grdCC`) from the
 * initial GET response (`rblParty=0` for both parties).
 */
export function extractTxSosCpcForm(
  html: string,
  pageUrl: string = TX_SOS_CPC_URL,
  buttonName: TxSosCpcButton = 'btnPC',
): TxSosCpcForm | { readonly kind: 'refused' } | null {
  const $ = load(html);
  if (isChallengePage($)) return { kind: 'refused' };

  const viewState = $('input[name="__VIEWSTATE"]').first();
  if (viewState.length !== 1) return null;
  const form = viewState.closest('form');
  if (form.length !== 1) return null;

  const actionUrl = URL.parse(form.attr('action') ?? '', pageUrl);
  if (!actionUrl || actionUrl.protocol !== 'https:' || actionUrl.hostname !== TX_SOS_CPC_HOST) {
    return null;
  }

  const partyInputs = form.find('input[name="rblParty"]');
  const button = form.find(`input[name="${buttonName}"]`);
  if (partyInputs.length === 0 || button.length !== 1) return null;

  const params = new URLSearchParams();
  for (const el of form.find('input[type="hidden"][name]').toArray()) {
    const name = $(el).attr('name');
    if (!name) continue;
    params.append(name, $(el).attr('value') ?? '');
  }
  if (!params.get('__VIEWSTATE')) return null;

  params.set('rblParty', '0');
  params.set(buttonName, button.attr('value') || '+');

  return { action: actionUrl.href, body: params.toString() };
}

export type ParseTxSosPrecinctOptions = {
  readonly minTotalRows?: number | undefined;
};

function findColumns(headers: readonly string[]): {
  readonly county: number;
  readonly party: number;
  readonly precinct: number;
  readonly name: number;
} | null {
  const findOne = (pattern: RegExp): number => {
    const matches: number[] = [];
    headers.forEach((h, i) => {
      if (pattern.test(h)) matches.push(i);
    });
    return matches.length === 1 ? (matches[0] ?? -1) : -1;
  };
  const county = findOne(/^county$/iu);
  const party = findOne(/^party$/iu);
  const precinct = findOne(/^precinct(?:\s*(?:#|no\.?|number))?$/iu);
  const name = findOne(/^(?:chair\s+)?name$/iu);
  if (county < 0 || party < 0 || precinct < 0 || name < 0) return null;
  return { county, party, precinct, name };
}

/**
 * Parses the `grdPC` table returned by `cpc-contact-report.aspx` after posting `rblParty=0` and
 * `btnPC=+`. Keeps only rows in the 151 reviewed 2026 primary counties, deduplicates identical
 * postings, withholds conflicting multi-row seats and multi-seat namesakes, and strips all PII.
 */
export function parseTxSosPrecinctChairsHtml(
  html: string,
  today: string,
  opts: ParseTxSosPrecinctOptions = {},
): DirectoryRead {
  const directory = TX_SOS_PRECINCT_CHAIRS.key;
  const invalid = { kind: 'format', directory, url: TX_SOS_CPC_URL } as const;
  if (!txSosPrecinctPeriod(today)) return invalid;

  const $ = load(html);
  if (isChallengePage($)) {
    return { kind: 'refused', directory, url: TX_SOS_CPC_URL, status: 200 };
  }

  const table = $('table#grdPC, table[id$="_grdPC"]').first();
  if (table.length !== 1) return invalid;

  const trs = table.find('tr').toArray();
  const headerRow = trs.shift();
  if (!headerRow) return invalid;

  const headers = $(headerRow)
    .children('th,td')
    .toArray()
    .map((c) => words($(c).text()));
  const cols = findColumns(headers);
  if (!cols) return invalid;

  const minTotalRows = opts.minTotalRows ?? TX_SOS_CPC_MIN_TOTAL_ROWS;
  if (trs.length < minTotalRows) return invalid;

  type SeatClaim = {
    readonly county: TxLoadedCounty;
    readonly party: TxPartyKey;
    readonly seat: string;
    readonly rawPrecinct: string;
    readonly holder: HolderName;
    readonly pid: string;
  };

  // Join by (county, party, seat) first so duplicate rows for one precinct are reconciled before
  // any row is emitted: identical person -> keep one; two different names or any unparseable rival
  // -> withhold the seat completely.
  const seatClaims = new Map<string, SeatClaim | 'ambiguous'>();
  let totalRecords = 0;

  for (const tr of trs) {
    const cells = $(tr).children('td');
    if (cells.length <= Math.max(cols.county, cols.party, cols.precinct, cols.name)) continue;
    totalRecords++;

    const rawCounty = words(cells.eq(cols.county).text());
    const rawParty = words(cells.eq(cols.party).text());
    const rawPrecinct = words(cells.eq(cols.precinct).text());
    const rawName = words(cells.eq(cols.name).text());

    const county = lookupTxLoadedCounty(rawCounty);
    if (!county) continue;

    const party = parseParty(rawParty);
    if (!party) continue;

    const seat = normalizeTxSosPrecinctCode(rawPrecinct, party);
    if (!seat || !texasKey(county.fips, seat)) continue;

    const seatKey = `${county.fips}|${party}|${seat}`;
    const holder = cleanSosChairName(rawName);
    if (!holder) {
      if (seatClaims.has(seatKey)) seatClaims.set(seatKey, 'ambiguous');
      continue;
    }

    const pid = personId(holder);
    const existing = seatClaims.get(seatKey);
    if (existing === undefined) {
      seatClaims.set(seatKey, { county, party, seat, rawPrecinct, holder, pid });
    } else if (existing !== 'ambiguous' && existing.pid !== pid) {
      seatClaims.set(seatKey, 'ambiguous');
    }
  }

  // Within a single county and party, one person cannot simultaneously chair two distinct
  // precincts (Tex. Elec. Code § 171.023(a)). Hold ambiguous namesakes across distinct seats.
  const seenPeopleByUnit = new Map<string, Set<string>>();
  const ambiguousPeopleByUnit = new Map<string, Set<string>>();
  for (const claim of seatClaims.values()) {
    if (claim === 'ambiguous') continue;
    const unitTag = `${claim.county.fips}|${claim.party}`;
    const seen = seenPeopleByUnit.get(unitTag) ?? new Set<string>();
    if (seen.has(claim.pid)) {
      const amb = ambiguousPeopleByUnit.get(unitTag) ?? new Set<string>();
      amb.add(claim.pid);
      ambiguousPeopleByUnit.set(unitTag, amb);
    }
    seen.add(claim.pid);
    seenPeopleByUnit.set(unitTag, seen);
  }

  const candidates: DirectoryRow[] = [];
  for (const claim of seatClaims.values()) {
    if (claim === 'ambiguous') continue;
    const unitTag = `${claim.county.fips}|${claim.party}`;
    if (ambiguousPeopleByUnit.get(unitTag)?.has(claim.pid)) continue;
    const partyLabel = PARTY_LABELS[claim.party];
    const row = directoryRow({
      directory,
      unit: {
        state: 'TX',
        kind: null,
        name: `${claim.county.name} County ${partyLabel} Party`,
        county: null,
      },
      officeTitle: ROLE_PREFIX + claim.seat,
      seat: claim.seat,
      holder: claim.holder,
      party: claim.party,
      sourceUrl: TX_SOS_CPC_URL,
      quote: [
        TX_SOS_CPC_QUOTE_PREFIX,
        `${claim.county.name} County`,
        partyLabel,
        `Precinct ${claim.rawPrecinct}`,
        claim.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

function findCountyChairColumns(headers: readonly string[]): {
  readonly county: number;
  readonly party: number;
  readonly name: number;
} | null {
  const findOne = (pattern: RegExp): number => {
    const matches: number[] = [];
    headers.forEach((h, i) => {
      if (pattern.test(h)) matches.push(i);
    });
    return matches.length === 1 ? (matches[0] ?? -1) : -1;
  };
  const county = findOne(/^county$/iu);
  const party = findOne(/^party$/iu);
  const name = findOne(/^(?:chair\s+)?name$/iu);
  if (county < 0 || party < 0 || name < 0) return null;
  return { county, party, name };
}

/**
 * Parses the `grdCC` table returned by `cpc-contact-report.aspx` after posting `rblParty=0` and
 * `btnCC=+`. Extracts Republican county chairs across all 254 Texas counties (Democratic county
 * chairs remain sourced solely from `tx-democratic-county-chairs`). Drops `TEST`, `STATE PARTY`,
 * blank-party, `VACANT`/placeholder, and conflicting duplicate rows, and strips all PII.
 */
export function parseTxSosRepublicanCountyChairsHtml(
  html: string,
  today: string,
  opts: ParseTxSosPrecinctOptions = {},
): DirectoryRead {
  const directory = TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key;
  const invalid = { kind: 'format', directory, url: TX_SOS_CPC_URL } as const;
  if (!txSosPrecinctPeriod(today)) return invalid;

  const $ = load(html);
  if (isChallengePage($)) {
    return { kind: 'refused', directory, url: TX_SOS_CPC_URL, status: 200 };
  }

  const table = $('table#grdCC, table[id$="_grdCC"]').first();
  if (table.length !== 1) return invalid;

  const trs = table.find('tr').toArray();
  const headerRow = trs.shift();
  if (!headerRow) return invalid;

  const headers = $(headerRow)
    .children('th,td')
    .toArray()
    .map((c) => words($(c).text()));
  const cols = findCountyChairColumns(headers);
  if (!cols) return invalid;

  const minTotalRows = opts.minTotalRows ?? TX_SOS_CC_MIN_TOTAL_ROWS;
  if (trs.length < minTotalRows) return invalid;

  type CountyClaim = {
    readonly county: TxLoadedCounty;
    readonly holder: HolderName;
    readonly pid: string;
  };

  const countyClaims = new Map<string, CountyClaim | 'ambiguous'>();
  let totalRecords = 0;

  for (const tr of trs) {
    const cells = $(tr).children('td');
    if (cells.length <= Math.max(cols.county, cols.party, cols.name)) continue;
    totalRecords++;

    const rawCounty = words(cells.eq(cols.county).text());
    const rawParty = words(cells.eq(cols.party).text());
    const rawName = words(cells.eq(cols.name).text());

    const county = lookupTxCounty(rawCounty);
    if (!county) continue;

    // Never guess party from a name; read Republican rows only (Democrats come from tx-party.ts).
    const party = parseParty(rawParty);
    if (party !== 'republican') continue;

    const holder = cleanSosChairName(rawName);
    if (!holder) {
      if (countyClaims.has(county.fips)) countyClaims.set(county.fips, 'ambiguous');
      continue;
    }

    const pid = personId(holder);
    const existing = countyClaims.get(county.fips);
    if (existing === undefined) {
      countyClaims.set(county.fips, { county, holder, pid });
    } else if (existing !== 'ambiguous' && existing.pid !== pid) {
      countyClaims.set(county.fips, 'ambiguous');
    }
  }

  const candidates: DirectoryRow[] = [];
  for (const claim of countyClaims.values()) {
    if (claim === 'ambiguous') continue;
    const row = directoryRow({
      directory,
      unit: {
        state: 'TX',
        kind: null,
        name: `${claim.county.name} County Republican Party`,
        county: `${claim.county.name} County`,
      },
      officeTitle: COUNTY_CHAIR_ROLE,
      holder: claim.holder,
      party: 'republican',
      sourceUrl: TX_SOS_CPC_URL,
      quote: [
        TX_SOS_CPC_QUOTE_PREFIX,
        `${claim.county.name} County`,
        'Republican',
        COUNTY_CHAIR_ROLE,
        claim.holder.full,
      ].join(SEP),
      readOn: today,
    });
    if (!rowCarriesContact(row)) candidates.push(row);
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (!rows.length) return invalid;

  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, 2, droppedContact, Math.max(0, totalRecords - rows.length)),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

/** Canonical office title for Republican County Chair across all 254 Texas counties. */
export function txSosRepublicanCountyChairTitle(unitName: string, role: string): string | null {
  if (role !== COUNTY_CHAIR_ROLE) return null;
  return allRepByUnitName.has(unitName) ? `${unitName} ${COUNTY_CHAIR_ROLE}` : null;
}

/** Validates provenance, party, and freshness before resolving the Republican county party unit. */
export function txSosRepublicanCountyChairUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  if (row.directory !== TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key) return null;
  const county = allRepByUnitName.get(row.unit_name);
  if (
    !county ||
    !row.name ||
    !cleanSosChairName(row.name) ||
    row.seat !== null ||
    row.source_url !== TX_SOS_CPC_URL ||
    row.unit_kind !== null ||
    row.office_title !== COUNTY_CHAIR_ROLE ||
    row.roster_party !== 'republican' ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txSosPrecinctPeriod(today) ||
    !txSosPrecinctPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  ) {
    return null;
  }

  const key = `party:TX:${county.fips}:republican`;
  const matches = units.filter(
    (u) =>
      u.source_key === key && u.state === 'TX' && u.kind === 'party' && u.name === row.unit_name,
  );
  return matches.length === 1 ? key : null;
}

/** County FIPS for a stored `tx-sos-precinct-chairs` row. */
export function txSosPrecinctChairCounty(
  row: Pick<DirectoryHolder, 'directory' | 'unit_name'>,
): string | null {
  if (row.directory !== TX_SOS_PRECINCT_CHAIRS.key) return null;
  return loadedByUnitName.get(row.unit_name)?.fips ?? null;
}

/** Exact November 2026 precinct district key (`precinct:TX:...`) for a stored SOS row. */
export function txSosPrecinctChairDistrict(row: DirectoryHolder): string | null {
  const fips = txSosPrecinctChairCounty(row);
  return fips && row.seat ? texasKey(fips, row.seat) : null;
}

/** Canonical office title for exact matching against expanded Texas precinct chair offices. */
export function txSosPrecinctChairTitle(
  unitName: string,
  title: string,
  seat: string | null,
): string | null {
  return seat && TX_PRECINCT_CODE_RE.test(seat) && title === ROLE_PREFIX + seat
    ? unitName + ' ' + title
    : null;
}

/** Validates every provenance, party, map, and freshness invariant before resolving the party unit. */
export function txSosPrecinctChairUnit(
  row: DirectoryHolder,
  units: readonly Pick<BJurisdiction, 'source_key' | 'state' | 'kind' | 'name'>[],
  today: string,
  carried = false,
): string | null {
  if (row.directory !== TX_SOS_PRECINCT_CHAIRS.key) return null;
  const info = loadedByUnitName.get(row.unit_name);
  if (
    !info ||
    !row.name ||
    !cleanSosChairName(row.name) ||
    !row.seat ||
    !texasKey(info.fips, row.seat) ||
    row.source_url !== TX_SOS_CPC_URL ||
    row.unit_kind !== null ||
    row.office_title !== ROLE_PREFIX + row.seat ||
    row.roster_party !== info.party ||
    row.term_start !== null ||
    row.term_end !== null ||
    !txSosPrecinctPeriod(today) ||
    !txSosPrecinctPeriod(row.read_on) ||
    row.read_on > today ||
    !(Date.parse(today) - Date.parse(row.read_on) <= (carried ? 60 : 7) * 86_400_000)
  ) {
    return null;
  }

  const key = `party:TX:${info.fips}:${info.party}`;
  const matches = units.filter(
    (u) =>
      u.source_key === key && u.state === 'TX' && u.kind === 'party' && u.name === row.unit_name,
  );
  return matches.length === 1 ? key : null;
}

/**
 * Indexes eligible expanded Texas precinct chair offices (`precinct:TX:...`, `ramp: 'precinct'`,
 * `office_type_id: 'party-precinct-committee'`, `seats: 1`) across all 151 loaded counties.
 * Never admits county stand-in offices (`county_approx:...`), 2020 VTDs, or public offices.
 */
export function txSosPrecinctChairOffices(
  refs: readonly OfficeRefRow[] | undefined,
): Map<string, string | null> {
  const found = new Map<string, string | null>();
  for (const r of refs ?? []) {
    if (!r.district_key.startsWith('precinct:TX:')) continue;
    const county = r.county_geoid;
    if (!county || !texasCounties.has(county)) continue;
    if (r.party !== 'democratic' && r.party !== 'republican') continue;
    const expectedUnit = `party:TX:${county}:${r.party}`;
    if (r.jurisdiction_key !== expectedUnit) continue;
    const k = `${r.jurisdiction_key}|${r.district_key}`;
    const ok =
      !found.has(k) &&
      r.ramp === 'precinct' &&
      r.origin === 's04-expand' &&
      r.office_type_id === 'party-precinct-committee' &&
      r.jurisdiction_kind === 'party' &&
      r.template_key === 'precinct-chair' &&
      r.seats === 1 &&
      r.template_seats === 1 &&
      r.partisan === true &&
      r.party_selection === 'primary_ballot' &&
      r.schedule === 'tx_party_primary' &&
      r.track_set === 'tx_party_office';
    found.set(k, ok ? r.slug : null);
  }
  return found;
}

/** Preserves any independent current officeholder or verified vacancy ahead of the state report. */
export function txSosPrecinctChairsFallback<
  T extends { readonly officeKey: string; readonly proof: { readonly source_url: string | null } },
>(
  rows: readonly T[],
  holders: readonly { readonly office_key: string; readonly until: string | null }[],
  vacancies: readonly { readonly office_key: string }[],
): T[] {
  const reserved = new Set(vacancies.map((v) => v.office_key));
  for (const h of holders) if (h.until === null) reserved.add(h.office_key);
  const seen = new Set<string>();
  for (const row of rows) {
    if (row.proof.source_url !== TX_SOS_CPC_URL || seen.has(row.officeKey)) {
      reserved.add(row.officeKey);
    }
    seen.add(row.officeKey);
  }
  return rows.filter((r) => !reserved.has(r.officeKey) || r.proof.source_url !== TX_SOS_CPC_URL);
}

/**
 * Every county-party precinct chair directory key in Texas, mapped to its county-party identifier
 * (`<fips>:<party>`). Used to guarantee that a county party roster and the statewide SOS report
 * are never combined for the same county and party.
 */
export const TX_COUNTY_PARTY_PRECINCT_CHAIR_UNITS: ReadonlyMap<string, string> = new Map<
  string,
  string
>([
  ...txChairs.map((c): readonly [string, string] => [c.key, `${c.fips}:${c.party.toLowerCase()}`]),
  ...TX_COUNTY_PARTY_CONFIGS.map((c): readonly [string, string] => [c.key, `${c.fips}:${c.party}`]),
  ...TX_PARTY_BATCH3_CONFIGS.map((c): readonly [string, string] => [c.key, `${c.fips}:${c.party}`]),
  ...TX_PARTY_BATCH4_CONFIGS.map((c): readonly [string, string] => [c.key, `${c.fips}:${c.party}`]),
  ...TX_PARTY_BATCH5_CONFIGS.map((c): readonly [string, string] => [c.key, `${c.fips}:${c.party}`]),
  ...TX_PARTY_BATCH6_CONFIGS.map((c): readonly [string, string] => [c.key, `${c.fips}:${c.party}`]),
  [TX_WILLIAMSON_DEMOCRATIC_CHAIRS.key, '48491:democratic'],
]);

function rowCountyPartyTag(row: Pick<DirectoryHolder, 'directory' | 'unit_name'>): string | null {
  if (row.directory === TX_SOS_PRECINCT_CHAIRS.key) {
    const info = loadedByUnitName.get(row.unit_name);
    return info ? `${info.fips}:${info.party}` : null;
  }
  return TX_COUNTY_PARTY_PRECINCT_CHAIR_UNITS.get(row.directory) ?? null;
}

const INTERRUPTED_OUTCOMES: ReadonlySet<string> = new Set([
  'fetch_error',
  'refused',
  'deferred',
  'failed',
  'format',
]);

/**
 * Enforces single-source-per-county-party precedence on raw directory rows before placement and
 * duplicate counting. When both `tx-sos-precinct-chairs` and a county party precinct-chair roster
 * have valid rows for the same `(county, party)`:
 * 1. A fresh (`ok`) read beats a carried read.
 * 2. On equal freshness, `tx-sos-precinct-chairs` wins.
 * 3. All rows from the losing source for that `(county, party)` are dropped so the two sources are
 *    never mixed and two spellings of one person ("Bob" vs "Robert") never collide on one seat.
 */
export function selectTxPrecinctChairRows<T extends DirectoryHolder>(input: {
  readonly rows: readonly T[];
  readonly outcomes?: Readonly<Record<string, string>> | undefined;
  readonly retainedChecks?: Readonly<Record<string, string>> | undefined;
  readonly today: string;
}): readonly T[] {
  const { rows, outcomes, retainedChecks, today } = input;
  const hasSos = rows.some((r) => r.directory === TX_SOS_PRECINCT_CHAIRS.key);
  const hasCountyParty = rows.some((r) => TX_COUNTY_PARTY_PRECINCT_CHAIR_UNITS.has(r.directory));
  if (!hasSos || !hasCountyParty) return rows;

  const freshness = (row: T): 'fresh' | 'carried' | null => {
    const status = outcomes?.[row.directory];
    const carried = status !== undefined && INTERRUPTED_OUTCOMES.has(status);
    if (status !== 'ok' && !carried) return null;
    if (carried && !retainedChecks?.[row.directory]) return null;
    const maxAgeDays = carried ? 60 : 7;
    if (row.read_on > today) return null;
    if (!(Date.parse(today) - Date.parse(row.read_on) <= maxAgeDays * 86_400_000)) return null;
    return carried ? 'carried' : 'fresh';
  };

  // Record best freshness per (county:party, isSos).
  const sosState = new Map<string, 'fresh' | 'carried'>();
  const countyState = new Map<string, 'fresh' | 'carried'>();

  for (const row of rows) {
    const tag = rowCountyPartyTag(row);
    if (!tag) continue;
    const state = freshness(row);
    if (!state) continue;
    if (row.directory === TX_SOS_PRECINCT_CHAIRS.key) {
      if (state === 'fresh' || !sosState.has(tag)) sosState.set(tag, state);
    } else if (state === 'fresh' || !countyState.has(tag)) {
      countyState.set(tag, state);
    }
  }

  // Decide the single winning source per contested (county, party).
  const winnerByTag = new Map<string, 'sos' | 'county'>();
  for (const [tag, sosFresh] of sosState) {
    const countyFresh = countyState.get(tag);
    if (!countyFresh) continue;
    // Fresh beats carried; on tie, state SOS report wins.
    const winner = countyFresh === 'fresh' && sosFresh === 'carried' ? 'county' : 'sos';
    winnerByTag.set(tag, winner);
  }
  if (winnerByTag.size === 0) return rows;

  return rows.filter((row) => {
    const tag = rowCountyPartyTag(row);
    if (!tag) return true;
    const winner = winnerByTag.get(tag);
    if (!winner) return true;
    const isSos = row.directory === TX_SOS_PRECINCT_CHAIRS.key;
    return winner === 'sos' ? isSos : !isSos;
  });
}

function unitKeyToCountyPartyTag(unitKey: string | undefined): string | null {
  const m = /^party:TX:(48\d{3}):(democratic|republican)$/u.exec(unitKey ?? '');
  return m?.[1] && m[2] ? `${m[1]}:${m[2]}` : null;
}

/**
 * Defense-in-depth single-source guard on placed Texas precinct-chair holdings before
 * `mergeRosterHolders`:
 * 1. Never allows both `tx-sos-precinct-chairs` and a county party precinct-chair directory for
 *    the same Texas county party unit (`party:TX:<fips>:<party>`).
 * 2. Joins by precinct (`officeKey`) first so two TX precinct-chair directory rows (even with
 *    different first-name spellings like "Bob" vs "Robert") never collide on a one-seat office.
 */
export function resolveTexasPrecinctChairHoldings<
  T extends {
    readonly kind: string;
    readonly directory?: string | undefined;
    readonly officeKey: string;
    readonly carried?: true | undefined;
  },
>(
  holdings: readonly T[],
  officeUnits: ReadonlyMap<string, string>,
): { readonly holdings: readonly T[]; readonly dropped: number } {
  const isTxPrecinctDir = (dir: string | undefined): dir is string =>
    dir !== undefined &&
    (dir === TX_SOS_PRECINCT_CHAIRS.key || TX_COUNTY_PARTY_PRECINCT_CHAIR_UNITS.has(dir));

  // Step 1: County-party unit-level single-source arbitration between SOS and county party lists.
  const sosFreshByUnit = new Map<string, 'fresh' | 'carried'>();
  const countyFreshByUnit = new Map<string, 'fresh' | 'carried'>();

  for (const h of holdings) {
    if (h.kind !== 'directory' || !isTxPrecinctDir(h.directory)) continue;
    const tag =
      unitKeyToCountyPartyTag(officeUnits.get(h.officeKey)) ??
      TX_COUNTY_PARTY_PRECINCT_CHAIR_UNITS.get(h.directory) ??
      null;
    if (!tag) continue;
    const state = h.carried === true ? 'carried' : 'fresh';
    if (h.directory === TX_SOS_PRECINCT_CHAIRS.key) {
      if (state === 'fresh' || !sosFreshByUnit.has(tag)) sosFreshByUnit.set(tag, state);
    } else if (state === 'fresh' || !countyFreshByUnit.has(tag)) {
      countyFreshByUnit.set(tag, state);
    }
  }

  const winnerByUnit = new Map<string, 'sos' | 'county'>();
  for (const [tag, sosFresh] of sosFreshByUnit) {
    const countyFresh = countyFreshByUnit.get(tag);
    if (!countyFresh) continue;
    winnerByUnit.set(tag, countyFresh === 'fresh' && sosFresh === 'carried' ? 'county' : 'sos');
  }

  const afterUnit: T[] = [];
  let dropped = 0;
  for (const h of holdings) {
    if (h.kind === 'directory' && isTxPrecinctDir(h.directory)) {
      const tag =
        unitKeyToCountyPartyTag(officeUnits.get(h.officeKey)) ??
        TX_COUNTY_PARTY_PRECINCT_CHAIR_UNITS.get(h.directory) ??
        null;
      const winner = tag ? winnerByUnit.get(tag) : undefined;
      if (winner) {
        const isSos = h.directory === TX_SOS_PRECINCT_CHAIRS.key;
        if ((winner === 'sos' && !isSos) || (winner === 'county' && isSos)) {
          dropped++;
          continue;
        }
      }
    }
    afterUnit.push(h);
  }

  // Step 2: Join by precinct (`officeKey`) first — if two TX precinct-chair directories still
  // claim the same one-seat precinct office, keep only the single preferred directory.
  const txPrecinctByOffice = new Map<string, T[]>();
  for (const h of afterUnit) {
    if (h.kind !== 'directory' || !isTxPrecinctDir(h.directory)) continue;
    const list = txPrecinctByOffice.get(h.officeKey) ?? [];
    list.push(h);
    txPrecinctByOffice.set(h.officeKey, list);
  }

  const droppedHoldings = new Set<T>();
  for (const list of txPrecinctByOffice.values()) {
    const dirs = new Set(list.map((h) => h.directory));
    if (dirs.size <= 1) continue;
    const ranked = [...list].sort((a, b) => {
      const aCarried = a.carried === true ? 1 : 0;
      const bCarried = b.carried === true ? 1 : 0;
      if (aCarried !== bCarried) return aCarried - bCarried;
      const aSos = a.directory === TX_SOS_PRECINCT_CHAIRS.key ? 0 : 1;
      const bSos = b.directory === TX_SOS_PRECINCT_CHAIRS.key ? 0 : 1;
      return aSos - bSos;
    });
    const winningDir = ranked[0]?.directory;
    for (const h of list) {
      if (h.directory !== winningDir) {
        droppedHoldings.add(h);
        dropped++;
      }
    }
  }

  if (droppedHoldings.size === 0 && dropped === 0) {
    return { holdings, dropped: 0 };
  }
  return {
    holdings: afterUnit.filter((h) => !droppedHoldings.has(h)),
    dropped,
  };
}

async function streamHtml(
  ctx: RunContext,
  directory: string,
  url: string,
  maxBytes: number,
  formBody?: string,
): Promise<string | DirectoryRead> {
  const parts: Uint8Array[] = [];
  let total = 0;
  const result = await ctx.fetcher.stream(
    {
      url,
      state: 'TX',
      class: 'adapter',
      transientStream: true,
      maxBytes,
      followRedirect: () => false,
      ...(formBody !== undefined
        ? {
            method: 'POST' as const,
            headers: { 'content-type': 'application/x-www-form-urlencoded' },
            body: Buffer.from(formBody, 'utf8'),
          }
        : {}),
    },
    async (body) => {
      for await (const chunk of body) {
        if (!(chunk instanceof Uint8Array) || (total += chunk.byteLength) > maxBytes) {
          return 'abort';
        }
        parts.push(chunk);
      }
      return 'done';
    },
  );
  if (result.kind !== 'streamed') return readFailure(directory, failureOf(url, result));
  if (result.aborted || result.status !== 200 || result.finalUrl !== url) {
    return { kind: 'fetch_error', directory, url };
  }
  return Buffer.concat(parts).toString('utf8');
}

/**
 * Reads the Texas Secretary of State County and Precinct Chairs Report via one GET + one POST
 * (`rblParty=0`, `btnPC=+`) for the 180 counties in the reviewed November 2026 precinct map.
 */
export async function readTxSosPrecinctChairs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_SOS_PRECINCT_CHAIRS.key;
  if (!txSosPrecinctPeriod(ctx.today)) {
    return { kind: 'not_found', directory, url: TX_SOS_CPC_URL };
  }

  const landing = await streamHtml(ctx, directory, TX_SOS_CPC_URL, 4_000_000);
  if (typeof landing !== 'string') return landing;

  const form = extractTxSosCpcForm(landing, TX_SOS_CPC_URL, 'btnPC');
  if (form === null) return { kind: 'format', directory, url: TX_SOS_CPC_URL };
  if ('kind' in form) {
    return { kind: 'refused', directory, url: TX_SOS_CPC_URL, status: 200 };
  }

  const reportHtml = await streamHtml(ctx, directory, form.action, 12_000_000, form.body);
  if (typeof reportHtml !== 'string') return reportHtml;

  return parseTxSosPrecinctChairsHtml(reportHtml, ctx.today);
}

/**
 * Reads the Texas Secretary of State County and Precinct Chairs Report via one GET + one POST
 * (`rblParty=0`, `btnCC=+`) for Republican county chairs across all 254 Texas counties.
 */
export async function readTxSosRepublicanCountyChairs(ctx: RunContext): Promise<DirectoryRead> {
  const directory = TX_SOS_REPUBLICAN_COUNTY_CHAIRS.key;
  if (!txSosPrecinctPeriod(ctx.today)) {
    return { kind: 'not_found', directory, url: TX_SOS_CPC_URL };
  }

  const landing = await streamHtml(ctx, directory, TX_SOS_CPC_URL, 4_000_000);
  if (typeof landing !== 'string') return landing;

  const form = extractTxSosCpcForm(landing, TX_SOS_CPC_URL, 'btnCC');
  if (form === null) return { kind: 'format', directory, url: TX_SOS_CPC_URL };
  if ('kind' in form) {
    return { kind: 'refused', directory, url: TX_SOS_CPC_URL, status: 200 };
  }

  const reportHtml = await streamHtml(ctx, directory, form.action, 4_000_000, form.body);
  if (typeof reportHtml !== 'string') return reportHtml;

  return parseTxSosRepublicanCountyChairsHtml(reportHtml, ctx.today);
}
