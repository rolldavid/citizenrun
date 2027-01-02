// Unified table-driven county local directory reader driven by `data/county-local-directories.yaml`.
// Supports block, table, inline, place-block, voter-report, and staff-card county lists across HTML
// and PDF documents while enforcing zero-PII streaming, place-name refusal, immediate board closing
// on every new title heading, MM/YYYY and pre-election freshness checks, missing-Census-place and
// over-seat fail-closed guards, and body-by-body edition retention.
import { Readable } from 'node:stream';
import { nameKey, type BJurisdiction } from '@citizenrun/shared';
import { MN_TURNED_PAGES, tidyMnTownLines, turnedPdfPageLines } from './mn-town-lines.ts';
import { load } from 'cheerio';
import {
  loadCountyDirectoryUnitAliasesSync,
  loadCountyLocalDirectoriesSync,
  type CountyDirectoryEditionLinkRule,
  type CountyDirectoryUnitAliasEntry,
  type CountyLocalDirectoryEntry,
} from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readXlsxSheets } from '../../lib/xlsx.ts';
import {
  compareDirectoryEditionsByBody,
  evaluateCountyDirectoryRefreshSchedule,
  isDirectoryEditionCurrent,
  isTermCurrentForElection,
  normalizeTermEndIso,
  resolveBareYearTermEndIso,
  type BodyEditionComparison,
  type CountyDirectoryRefreshDecision,
} from '../../stages/local/roster-retention.ts';
import {
  cleanHolder,
  cleanHolderWithNameFallback,
  finalizeDirectoryRead,
  isPdfBytes,
  normalizeCase,
  normalizeParty,
  pdfPageLines,
  streamTransient,
  type PdfLine,
} from './batch23-shared.ts';
import {
  IL_MUNICIPAL_MAY_HANDOVER_CUTOFF,
  IL_SPECIAL_DISTRICT_SECTION_DIRECTORIES,
  IL_TOWNSHIP_MAX_HOLDERS,
  IL_TOWNSHIP_MAX_TRUSTEES,
  isHeldByIlMunicipalTurnover,
  parseIlCountyBookSpecialDistrictsPages,
  readIlCountyBook,
} from './il-county-books.ts';
import {
  SANTA_CRUZ_CATEGORIES,
  canonicalizeSantaCruzUrl,
  parseSantaCruzAllBoardLinks,
  parseSantaCruzBoardPage,
  parseSantaCruzCategoryLinks,
  readCaRegistrarDirectory,
} from './ca-registrar-directories.ts';
export {
  SANTA_CRUZ_CATEGORIES,
  canonicalizeSantaCruzUrl,
  parseSantaCruzAllBoardLinks,
  parseSantaCruzBoardPage,
  parseSantaCruzCategoryLinks,
};
import { readCaVoterFeedDirectory } from './ca-voter-feed.ts';
import { readFlSoeDirectory } from './fl-soe-directories.ts';
import { readMidAtlanticLocalDirectory } from './midatlantic-local-directories.ts';
import { readSouthLocalDirectory } from './south-local-directories.ts';
import { readIdOrLocalDirectory } from './id-or-local-directories.ts';
import { readNjCountyDirectory } from './nj-county-directories.ts';
import { readWyBudgetForms } from './wy-budget-forms.ts';
import { readWyCountyDirectory } from './wy-county-directories.ts';
import { readMiWiCountyBook } from './mi-wi-county-books.ts';
import { readCountyCellBook } from './county-cell-books.ts';
import { readMidwestLocalDirectory } from './midwest-local-directories.ts';
import { readMnCountyTownPages } from './mn-county-town-pages.ts';
import { readCountyTownPages, readWiGreenCountyDirectoryPdf } from './county-town-pages.ts';
import { readMoLocalDirectory } from './mo-local-directories.ts';
import { readOhCountyDirectory } from './oh-county-directories.ts';
import { readPaCountyDirectory } from './pa-county-directories.ts';
import { readPlainsCountyDirectory } from './plains-county-directories.ts';
import {
  WI_COUNTY_BOARD_IDS,
  isWiCountyBoardDirectory,
  readWiCountyBoard,
} from './wi-county-boards.ts';
import {
  hasCustomPaNjCountyParser,
  readCustomPaNjCountyDirectory,
} from './pa-nj-county-directories.ts';
import { readTxCountyTaxDirectory } from './tx-open-county-tax-boards.ts';
import {
  BLOCK_HEADING_READER_EXCLUDED_DIRECTORIES,
  DISTRICT_TABLE_READER_DIRECTORIES,
  DYNAMIC_CLOCK_DATE_DIRECTORIES,
  OLD_EDITION_PARTIAL_READ_DIRECTORIES,
  extractEmbeddedDocumentDate,
  formatUndatedProvenanceNote,
  isSeatNotVotedSinceEdition,
  parseCensusAnchoredBlockDirectory,
  parseDistrictTableDirectory,
  unitBelongsToCounty,
  type BlockExpectedUnit,
  type CountyScopedJurisdiction,
} from './county-directory-block-readers.ts';
import {
  cleanRows,
  directoryRow,
  holderName,
  isNonPersonDirectoryPhrase,
  isTermEndBeyondReaderFloor,
  officialUrl,
  readFailure,
  rowCarriesContact,
  withoutContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectoryUnitKind,
  type HolderName,
} from './types.ts';

export { evaluateCountyDirectoryRefreshSchedule, type CountyDirectoryRefreshDecision };

export const SOURCE_IDS = [
  'ca-alameda-local-directory',
  'ca-butte-local-directory',
  'ca-madera-local-directory',
  'ca-mariposa-local-directory',
  'ca-placer-local-directory',
  'ca-san-mateo-school-directory',
  'ca-san-mateo-special-district-directory',
  'ca-stanislaus-local-directory',
  'ca-yolo-local-directory',
  'ca-yolo-special-districts',
  'wi-ashland-local-directory',
  'wi-bayfield-local-directory',
  'wi-brown-local-directory',
  'wi-burnett-local-directory',
  'wi-calumet-local-directory',
  'wi-chippewa-local-directory',
  'wi-clark-local-directory',
  'wi-columbia-local-directory',
  'wi-crawford-local-directory',
  'wi-door-local-directory',
  'wi-grant-local-directory',
  'wi-jefferson-local-directory',
  'wi-juneau-local-directory',
  'wi-kewaunee-local-directory',
  'wi-manitowoc-treasurers',
  'wi-marinette-local-directory',
  'wi-oneida-local-directory',
  'wi-ozaukee-local-directory',
  'wi-pepin-local-directory',
  'wi-pierce-local-directory',
  'wi-polk-local-directory',
  'wi-portage-local-directory',
  'wi-richland-local-directory',
  'wi-rusk-local-directory',
  'wi-sauk-local-directory',
  'wi-shawano-local-directory',
  'wi-vernon-local-directory',
  'wi-walworth-local-directory',
  'wi-washburn-local-directory',
  'wi-washington-local-directory',
  'wi-waukesha-local-directory',
  'wi-wood-local-directory',
  'ny-albany-local-directory',
  'ny-broome-local-directory',
  'ny-cayuga-local-directory',
  'ny-clinton-local-directory',
  'ny-delaware-local-directory',
  'ny-erie-local-directory',
  'ny-essex-local-directory',
  'ny-herkimer-local-directory',
  'ny-jefferson-local-directory',
  'ny-lewis-local-directory',
  'ny-nassau-local-directory',
  'ny-oneida-local-directory',
  'ny-onondaga-local-directory',
  'ny-oswego-local-directory',
  'ny-putnam-local-directory',
  'ny-saratoga-local-directory',
  'ny-schoharie-local-directory',
  'ny-st-lawrence-local-directory',
  'ny-steuben-local-directory',
  'ny-sullivan-local-directory',
  'ny-warren-local-directory',
  'ny-wyoming-local-directory',
  'ny-monroe-local-directory',
  'ny-niagara-local-directory',
  'ny-tioga-local-directory',
  'ny-cortland-local-directory',
  'ny-seneca-local-directory',
  'ny-otsego-local-directory',
  'ny-franklin-local-directory',
  'ny-fulton-local-directory',
  'ny-wayne-local-directory',
  'ny-jefferson-councils-directory',
  'ny-cattaraugus-local-directory',
  'ca-ventura-local-directory',
  'or-umatilla-local-directory',
  'wa-clallam-local-directory',
  'wa-cowlitz-local-directory',
  'wa-pend-oreille-local-directory',
  'wa-san-juan-local-directory',
  'wa-skagit-local-directory',
  'wa-skagit-dike-drainage-directory',
  'tx-atascosa-local-directory',
  'tx-brazoria-local-directory',
  'tx-dewitt-local-directory',
  'tx-ellis-local-directory',
  'tx-hood-local-directory',
  'tx-palo-pinto-local-directory',
  'az-cochise-local-directory',
  'ga-upson-local-directory',
  'ga-whitfield-local-directory',
  'id-teton-local-directory',
  'mt-lake-local-directory',
  'mt-lincoln-local-directory',
  'or-yamhill-local-directory',
  'sc-cherokee-local-directory',
  'sc-georgetown-local-directory',
  'va-accomack-town-directory',
  'va-accomack-local-directory',
  'wy-audit-special-district-budgets',
  'wy-uinta-local-directory',
  'wy-weston-local-directory',
  'wy-carbon-local-directory',
  'wy-park-local-directory',
  'wy-crook-local-directory',
  'wy-platte-local-directory',
  'wy-teton-local-directory',
  'wy-albany-local-directory',
  'wy-sheridan-local-directory',
  'wy-converse-local-directory',
  'wy-johnson-local-directory',
  'wy-niobrara-local-directory',
  'wi-langlade-local-directory',
  'mi-alcona-directory',
  'mi-barry-directory',
  'mi-benzie-directory',
  'mi-cass-directory',
  'mi-eaton-directory',
  'mi-gratiot-directory',
  'mi-lenawee-directory',
  'mi-manistee-directory',
  'mi-marquette-directory',
  'mi-menominee-directory',
  'mi-newaygo-directory',
  'mi-oakland-county-directory',
  'mi-oceana-directory',
  'mi-shiawassee-directory',
  'mi-tuscola-directory',
  'mi-wexford-townships',
  'il-boone-local-directory',
  'il-effingham-local-directory',
  'il-grundy-local-directory',
  'il-jo-daviess-local-directory',
  'il-knox-local-directory',
  'il-logan-local-directory',
  'il-peoria-local-directory',
  'il-shelby-local-directory',
  'il-stark-local-directory',
  'il-stephenson-local-directory',
  'il-tazewell-local-directory',
  'il-vermilion-local-directory',
  'il-washington-local-directory',
  'il-woodford-local-directory',
  'il-henry-local-directory',
  'il-livingston-local-directory',
  'il-macon-local-directory',
  'il-lasalle-local-directory',
  'il-carroll-local-directory',
  'il-whiteside-municipal-directory',
  'il-cass-local-directory',
  'il-montgomery-local-directory',
  'il-cumberland-local-directory',
  'il-adams-villages-directory',
  'il-bond-local-directory',
  'il-marion-local-directory',
  'il-hancock-local-directory',
  'il-scott-local-directory',
  'il-mercer-townships-directory',
  'il-fulton-highway-commissioners',
  'il-lee-highway-commissioners',
  'il-mclean-highway-commissioners',
  'il-fayette-highway-commissioners',
  'il-jackson-highway-commissioners',
  'il-dewitt-highway-commissioners',
  'il-clay-highway-commissioners',
  'il-franklin-highway-commissioners',
  'il-schuyler-highway-commissioners',
  'il-crawford-highway-commissioners',
  'il-piatt-highway-commissioners',
  'il-moultrie-highway-commissioners',
  'il-putnam-highway-commissioners',
  'il-pike-highway-commissioners',
  'il-richland-highway-commissioners',
  'il-greene-highway-commissioners',
  'il-saline-township-assessors',
  'il-will-highway-commissioners',
  'il-jefferson-township-assessors',
  'il-fayette-township-assessors',
  'il-fulton-township-assessors',
  'il-iroquois-township-assessors',
  'il-dewitt-township-assessors',
  'il-jackson-township-assessors',
  'il-edgar-township-assessors',
  'il-moultrie-township-assessors',
  'il-mcdonough-township-assessors',
  'il-kankakee-township-assessors',
  'il-brown-township-assessors',
  'il-crawford-township-assessors',
  'il-franklin-township-assessors',
  'il-marshall-townships-directory',
  'il-iroquois-highway-commissioners',
  'il-quad-cities-regional-directory',
  'mn-anoka-local-directory',
  'mn-brown-local-directory',
  'mn-carlton-local-directory',
  'mn-clearwater-local-directory',
  'mn-cottonwood-local-directory',
  'mn-hubbard-local-directory',
  'mn-kandiyohi-local-directory',
  'mn-marshall-local-directory',
  'mn-martin-local-directory',
  'mn-pennington-local-directory',
  'mn-pine-local-directory',
  'mn-roseau-local-directory',
  'mn-swift-local-directory',
  'mn-wabasha-local-directory',
  'mn-waseca-local-directory',
  'mn-wilkin-local-directory',
  'mn-winona-local-directory',
  'mn-itasca-townships-directory',
  'mn-itasca-cities-directory',
  'mn-otter-tail-townships-directory',
  'mn-steele-local-directory',
  'mn-chippewa-local-directory',
  'mn-chippewa-cities-directory',
  'mn-jackson-local-directory',
  'mn-le-sueur-local-directory',
  'mn-renville-local-directory',
  'mn-pipestone-local-directory',
  'mn-kittson-local-directory',
  'mn-lincoln-local-directory',
  'mn-red-lake-local-directory',
  'mn-traverse-local-directory',
  'mn-rock-local-directory',
  'mn-swift-townships-directory',
  'mn-cottonwood-townships-directory',
  'mn-kanabec-townships-directory',
  'mn-watonwan-townships-directory',
  'mn-dodge-townships-directory',
  'mn-mille-lacs-townships-directory',
  'mn-rock-cities-directory',
  'mn-crow-wing-cities-directory',
  'mn-freeborn-cities-directory',
  'mn-clay-cities-directory',
  'mn-mower-cities-directory',
  'mn-morrison-cities-directory',
  'mn-stevens-cities-directory',
  'mn-fillmore-cities-directory',
  'mn-polk-cities-directory',
  'mn-kandiyohi-cities-directory',
  'mn-aitkin-townships-directory',
  'mn-mcleod-townships-directory',
  'mn-grant-townships-directory',
  'mn-todd-townships-directory',
  'mn-stearns-townships-directory',
  'mn-wadena-townships-directory',
  'wi-price-local-directory',
  'wi-trempealeau-local-directory',
  'wi-eau-claire-local-directory',
  'wi-iowa-local-directory',
  'wi-oconto-local-directory',
  'wi-adams-local-directory',
  'wi-barron-local-directory',
  'mi-antrim-local-directory',
  'mi-chippewa-local-directory',
  'mi-emmet-local-directory',
  'mi-isabella-local-directory',
  'mi-mackinac-local-directory',
  'mi-luce-local-directory',
  'mi-houghton-local-directory',
  'mi-mecosta-local-directory',
  'mi-presque-isle-local-directory',
  'mi-wayne-school-boards',
  'mi-maresa-school-boards',
  'mi-charemisd-school-boards',
  ...WI_COUNTY_BOARD_IDS,
  'nd-williams-townships-directory',
  'nd-williams-cities-directory',
  'nd-divide-townships-directory',
  'nd-ransom-townships-directory',
  'nd-cavalier-local-directory',
  'nd-traill-local-directory',
  'nd-steele-townships-directory',
  'nd-sheridan-local-directory',
  'nd-richland-cities-directory',
  'nd-richland-townships-directory',
  'nd-foster-townships-directory',
  'nd-burleigh-townships-directory',
  'nd-lamoure-townships-directory',
  'nd-pembina-townships-directory',
  'nd-bottineau-townships-directory',
  'nd-bottineau-cities-directory',
  'nd-adams-townships-directory',
  'nd-nelson-townships-directory',
  'nd-mclean-school-boards',
  'sd-yankton-townships-directory',
  'sd-hamlin-townships-directory',
  'sd-mcpherson-townships-directory',
  'sd-codington-townships-directory',
  'sd-brule-townships-directory',
  'sd-brown-townships-directory',
  'sd-moody-townships-directory',
  'sd-hutchinson-townships-directory',
  'ks-cowley-townships-directory',
  'ks-pottawatomie-townships-directory',
  'ks-mcpherson-townships-directory',
  'ks-rice-townships-directory',
  'ks-dickinson-townships-directory',
  'ks-greenwood-townships-directory',
  'ks-harvey-townships-directory',
  'ks-riley-townships-directory',
  'ks-wabaunsee-townships-directory',
  'ks-rooks-townships-directory',
  'ks-atchison-cities-directory',
  'ks-atchison-townships-directory',
  'ks-brown-townships-directory',
  'ks-brown-cities-directory',
  'ks-allen-townships-directory',
  'ks-leavenworth-townships-directory',
  'ks-doniphan-townships-directory',
  'ks-doniphan-cities-directory',
  'ks-chase-townships-directory',
  'ks-thomas-school-boards',
  'ks-marshall-townships-directory',
  'ks-jefferson-townships-directory',
  'ks-shawnee-townships-directory',
  'ks-meade-townships-directory',
  'ks-geary-townships-directory',
  'oh-auglaize-townships-directory',
  'oh-belmont-townships-directory',
  'oh-brown-townships-directory',
  'oh-clinton-townships-directory',
  'oh-coshocton-townships-directory',
  'oh-defiance-townships-directory',
  'oh-hardin-townships-directory',
  'oh-hocking-townships-directory',
  'oh-holmes-townships-directory',
  'oh-huron-townships-directory',
  'oh-jackson-townships-directory',
  'oh-knox-local-directory',
  'oh-logan-townships-directory',
  'oh-marion-townships-directory',
  'oh-putnam-townships-directory',
  'oh-putnam-villages-directory',
  'oh-scioto-townships-directory',
  'oh-union-townships-directory',
  'oh-vinton-townships-directory',
  'oh-warren-local-directory',
  'oh-washington-townships-directory',
  'ks-barton-cities-directory',
  'ks-bourbon-local-directory',
  'ks-ellsworth-townships-directory',
  'ks-ford-townships-directory',
  'ks-franklin-townships-directory',
  'ks-franklin-cities-directory',
  'ks-nemaha-townships-directory',
  'ks-nemaha-cities-directory',
  'ks-pratt-local-directory',
  'ks-smith-townships-directory',
  'ks-smith-cities-directory',
  'ks-stafford-townships-directory',
  'ks-sumner-townships-directory',
  'ks-sumner-cities-directory',
  'ks-thomas-townships-directory',
  'ks-thomas-cities-directory',
  'sd-clay-townships-directory',
  'sd-davison-townships-directory',
  'sd-deuel-townships-directory',
  'sd-deuel-municipal-directory',
  'sd-grant-townships-directory',
  'sd-kingsbury-townships-directory',
  'sd-lake-townships-directory',
  'sd-lincoln-townships-directory',
  'sd-mccook-townships-directory',
  'sd-miner-townships-directory',
  'nd-burke-townships-directory',
  'nd-eddy-townships-directory',
  'nd-renville-townships-directory',
  'nd-towner-townships-directory',
  'nd-walsh-cities-directory',
  'nd-ward-local-directory',
  'oh-butler-local-directory',
  'oh-gallia-local-directory',
  'oh-muskingum-villages-directory',
  'oh-muskingum-townships-directory',
  'oh-noble-townships-directory',
  'oh-paulding-townships-directory',
  'oh-wayne-townships-directory',
  'oh-wyandot-townships-directory',
  'oh-wyandot-villages-directory',
  'mo-knox-municipal-directory',
  'mn-olmsted-march-2024-townships',
  'oh-mahoning-local-directory',
  'oh-morrow-local-directory',
  'oh-ottawa-local-directory',
  'oh-sandusky-villages-directory',
  'oh-trumbull-school-boards',
  'mo-bates-townships-directory',
  'mo-texas-townships-directory',
  'mo-vernon-townships-directory',
  'mo-daviess-local-directory',
  'mo-barton-townships-directory',
  'mo-boonslick-region-municipal-directory',
  'mo-meramec-region-municipal-directory',
  'mo-semorpc-municipal-directory',
  'mo-scocog-municipal-directory',
  'mo-jackson-school-boards',
  'mo-jackson-cities',
  'mo-polk-special-districts',
  'mo-pettis-local-directory',
  'mo-audrain-municipal-directory',
  'mo-andrew-municipal-directory',
  'mo-ralls-municipal-directory',
  'mo-carroll-municipal-directory',
  'mo-carroll-townships-directory',
  'mo-dekalb-townships-directory',
  'mo-linn-townships-directory',
  'ca-contra-costa-local-directory',
  'ca-shasta-local-directory',
  'ca-san-bernardino-local-directory',
  'ca-sacramento-local-directory',
  'ca-santa-cruz-local-directory',
  'ca-sonoma-special-district-directory',
  'fl-palm-beach-league-cities',
  'fl-broward-league-cities',
  'fl-orange-local-directory',
  'fl-volusia-local-directory',
  'fl-manatee-local-directory',
  'fl-seminole-local-directory',
  'fl-gadsden-local-directory',
  'fl-escambia-local-directory',
  'fl-putnam-local-directory',
  'fl-indian-river-local-directory',
  'fl-hendry-local-directory',
  'fl-bradford-local-directory',
  'fl-dixie-local-directory',
  'fl-highlands-local-directory',
  'fl-gilchrist-local-directory',
  'fl-hamilton-local-directory',
  'fl-citrus-local-directory',
  'fl-brevard-special-districts',
  'fl-franklin-local-directory',
  'fl-gulf-local-directory',
  'fl-madison-local-directory',
  'fl-jefferson-local-directory',
  'fl-taylor-local-directory',
  'fl-union-local-directory',
  'fl-leon-school-board',
  'fl-washington-school-board',
  'fl-jackson-school-board',
  'fl-lafayette-school-board',
  'fl-st-lucie-school-board',
  'fl-liberty-school-board',
  'fl-holmes-school-board',
  'de-udel-municipal-directory',
  'md-frederick-local-directory',
  'md-carroll-local-directory',
  'va-northampton-local-directory',
  'va-greensville-jarratt-directory',
  'sc-bcdcog-regional-directory',
  'sc-anderson-local-directory',
  'wv-region3-regional-directory',
  'wv-sos-school-boards',
  'wv-fayette-municipalities',
  'wv-region4-regional-directory',
  'wv-region6-regional-directory',
  'wv-region9-regional-directory',
  'wv-middlebourne-town-directory',
  'wv-cairo-town-directory',
  'wv-clearview-village-directory',
  'wv-flatwoods-town-directory',
  'wv-elkins-city-directory',
  'al-cahaba-valley-fire-district',
  'al-jefferson-constables',
  'al-warc-regional-directory',
  'ar-crawford-local-directory',
  'ar-ashley-municipalities',
  'ga-dekalb-local-directory',
  'ga-houston-local-directory',
  'ga-effingham-local-directory',
  'ga-fayette-local-directory',
  'ga-forsyth-local-directory',
  'ga-henry-local-directory',
  'ga-oconee-local-directory',
  'ga-talbot-local-directory',
  'ga-walker-local-directory',
  'ga-coastal-rc-regional-directory',
  'ga-swga-rc-regional-directory',
  'ga-carroll-unopposed-2025',
  'ga-walton-local-directory',
  'ga-washington-municipalities',
  'ga-madison-municipalities',
  'ky-boone-local-directory',
  'ky-pennyrile-regional-directory',
  'ky-hopkins-city-mayors',
  'ky-pike-local-directory',
  'ky-floyd-local-directory',
  'la-jackson-municipalities',
  'ms-rankin-local-directory',
  'tn-sullivan-local-directory',
  'tn-dyer-local-directory',
  'tn-wilson-local-directory',
  'tn-tipton-local-directory',
  'tn-monroe-local-directory',
  'tn-dekalb-local-directory',
  'tn-hamilton-local-directory',
  'tn-hardin-local-directory',
  'tn-hardeman-local-directory',
  'tn-johnson-local-directory',
  'tn-crockett-cities-directory',
  'tn-crockett-school-boards',
  'tn-montgomery-local-directory',
  'tn-humphreys-school-board',
  'tn-scott-local-directory',
  'tn-scott-school-board',
  'tn-van-buren-local-directory',
  'tn-unicoi-local-directory',
  'tn-pickett-local-directory',
  'or-clatsop-local-directory',
  'or-hood-river-local-directory',
  'id-bingham-local-directory',
  'id-cassia-local-directory',
  'id-idaho-county-local-directory',
  'id-power-county-local-directory',
  'pa-lycoming-constables',
  'pa-adams-constables',
  'pa-cumberland-local-directory',
  'pa-erie-local-directory',
  'pa-beaver-local-directory',
  'pa-centre-local-directory',
  'pa-pike-local-directory',
  'pa-lebanon-local-directory',
  'pa-juniata-local-directory',
  'pa-snyder-local-directory',
  'pa-armstrong-local-directory',
  'pa-wyoming-tax-collectors',
  'pa-venango-tax-collectors',
  'pa-monroe-local-directory',
  'nj-ocean-school-directory',
  'nj-ocean-local-directory',
  'nj-cape-may-local-directory',
  'nj-bergen-local-directory',
  'nj-gloucester-local-directory',
  'nj-hunterdon-local-directory',
  'nj-hunterdon-school-directory',
  'nj-union-local-directory',
  'nj-cumberland-local-directory',
  'ca-fresno-special-district-directory',
  'sc-upper-savannah-regional-directory',
  'tn-scott-town-of-huntsville',
  'tn-scott-town-of-oneida',
  'tn-scott-town-of-winfield',
  'tn-scott-oneida-special-school-district',
  'pa-dauphin-local-directory',
  'pa-somerset-local-directory',
  'pa-huntingdon-local-directory',
  'pa-lycoming-local-directory',
  'pa-indiana-tax-collectors',
  'tx-galveston-cad-directory',
  'tx-wharton-tax-districts',
  'tx-colorado-tax-districts',
  'tx-lavaca-tax-districts',
  'tx-coke-tax-districts',
  'wi-douglas-town-pages',
  'wi-buffalo-town-pages',
  'wi-sawyer-town-pages',
  'wi-iron-town-pages',
  'wi-green-local-directory',
  'ar-crittenden-town-pages',
  'il-warren-town-pages',
  'mi-osceola-town-pages',
  'mi-missaukee-town-pages',
  'mi-sanilac-town-pages',
  'mt-dawson-local-directory',
  'mt-beaverhead-local-directory',
  'mt-gardiner-resort-directory',
  'mt-petroleum-winnett-directory',
  'mt-prairie-local-directory',
  'mt-daniels-local-directory',
  'pa-warren-local-directory',
  'pa-wayne-local-directory',
  'pa-potter-local-directory',
  'pa-northumberland-local-directory',
  'pa-fulton-local-directory',
  'pa-luzerne-lwv-directory',
  'pa-lawrence-township-supervisors',
  'pa-lawrence-school-boards',
  'pa-lawrence-mayors',
  'pa-lawrence-tax-collectors',
] as const;

export type CountyLocalDirectoryId = (typeof SOURCE_IDS)[number];

/** Reader tuple compatible with `DIRECTORY_READERS` in stage 9b and per-state reader modules. */
export type CountyLocalDirectoryReader = readonly [
  directory: string,
  read: (
    ctx: RunContext,
    browser: unknown,
    units?: readonly BJurisdiction[],
  ) => Promise<DirectoryRead>,
];

let cachedEntries: readonly CountyLocalDirectoryEntry[] | null = null;

function entriesCache(): readonly CountyLocalDirectoryEntry[] {
  if (cachedEntries === null) {
    cachedEntries = loadCountyLocalDirectoriesSync();
  }
  return cachedEntries;
}

/** Returns configured county local directories, optionally filtered to a two-letter state code. */
export function countyLocalDirectories(state?: string): readonly CountyLocalDirectoryEntry[] {
  const all = entriesCache();
  if (state === undefined) return all;
  const upper = state.toUpperCase();
  return all.filter((entry) => entry.state === upper);
}

/** Returns the set of configured county local directory keys for fallback filtering. */
export function countyLocalDirectoryKeys(state?: string): ReadonlySet<string> {
  return new Set(countyLocalDirectories(state).map((entry) => entry.directory));
}

/** All configured county local directory keys, ready to pass to `leagueFallback`. */
export const COUNTY_LOCAL_DIRECTORY_KEYS: ReadonlySet<string> = countyLocalDirectoryKeys();

/**
 * Returns `[directoryKey, readerFn]` tuples for all configured county lists in `state`,
 * suitable for one-line spread into a state's reader list (`...countyLocalDirectoryReaders('CA')`).
 */
export function countyLocalDirectoryReaders(state: string): readonly CountyLocalDirectoryReader[] {
  return countyLocalDirectories(state).map((entry): CountyLocalDirectoryReader => [
    entry.directory,
    (ctx, _browser, units) =>
      readCountyLocalDirectory(ctx, entry, units !== undefined ? { units } : {}),
  ]);
}

// --- Edition link discovery ---

export type DiscoveredEdition = {
  readonly url: string;
  readonly year: number | null;
  readonly date: string | null;
};

function extractLinkDate(text: string): {
  readonly year: number | null;
  readonly date: string | null;
} {
  const iso = /\b(20[2-3]\d)[-_./](0?[1-9]|1[0-2])[-_./](0?[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[1] !== undefined && iso[2] !== undefined && iso[3] !== undefined) {
    const date = `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
    return { year: Number(iso[1]), date };
  }
  const mdy = /\b(0?[1-9]|1[0-2])[-_./](0?[1-9]|[12]\d|3[01])[-_./](20[2-3]\d)\b/u.exec(text);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const date = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
    return { year: Number(mdy[3]), date };
  }
  const compact = /\b(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(20[2-3]\d)\b/u.exec(text);
  if (compact?.[1] !== undefined && compact[2] !== undefined && compact[3] !== undefined) {
    const date = `${compact[3]}-${compact[1]}-${compact[2]}`;
    return { year: Number(compact[3]), date };
  }
  const mdyShort =
    /(?:^|[^\d])(0?[1-9]|1[0-2])[._/-](0?[1-9]|[12]\d|3[01])[._/-](2\d)(?:[^\d]|$)/u.exec(text);
  if (mdyShort?.[1] !== undefined && mdyShort[2] !== undefined && mdyShort[3] !== undefined) {
    const year = 2000 + Number(mdyShort[3]);
    const date = `${String(year)}-${mdyShort[1].padStart(2, '0')}-${mdyShort[2].padStart(2, '0')}`;
    return { year, date };
  }
  const years = [...text.matchAll(/\b(20[2-3]\d)\b/gu)].map((m) => Number(m[1]));
  if (years.length > 0) {
    return { year: Math.max(...years), date: null };
  }
  return { year: null, date: null };
}

/**
 * Finds the newest edition link on a county landing page matching `rule`.
 * Always orders candidates by year descending, then extracted file date descending,
 * never blindly picking the first matching link on the page.
 */
export function discoverEditionUrl(
  html: string,
  baseUrl: string,
  rule: CountyDirectoryEditionLinkRule,
): DiscoveredEdition | null {
  if (rule.pick === 'direct') {
    const info = extractLinkDate(rule.direct_url);
    return { url: rule.direct_url, year: info.year, date: info.date };
  }
  const hrefRe = rule.href_pattern !== null ? new RegExp(rule.href_pattern, 'iu') : null;
  const textRe = rule.text_pattern !== null ? new RegExp(rule.text_pattern, 'iu') : null;
  const $ = load(html);
  const candidates: DiscoveredEdition[] = [];
  const seen = new Set<string>();

  $('a[href]').each((_idx, el) => {
    const rawHref = $(el).attr('href')?.trim();
    if (!rawHref || rawHref.startsWith('#') || /^javascript:/iu.test(rawHref)) return;
    let resolved: string;
    try {
      resolved = new URL(rawHref, baseUrl).toString();
    } catch {
      return;
    }
    const safe = officialUrl(resolved);
    if (safe === null || seen.has(safe)) return;

    const anchorText = words($(el).text());
    let decodedUrl = safe;
    try {
      decodedUrl = decodeURIComponent(safe);
    } catch {
      decodedUrl = safe;
    }
    const hrefMatch =
      hrefRe === null || hrefRe.test(safe) || hrefRe.test(rawHref) || hrefRe.test(decodedUrl);
    const textMatch = textRe === null || textRe.test(anchorText) || textRe.test(decodedUrl);
    if (!hrefMatch || !textMatch) return;

    seen.add(safe);
    const fromHref = extractLinkDate(decodedUrl);
    const fromText = extractLinkDate(anchorText);
    const year =
      fromHref.year !== null && fromText.year !== null
        ? Math.max(fromHref.year, fromText.year)
        : (fromHref.year ?? fromText.year);
    const date =
      fromHref.date !== null && fromText.date !== null
        ? fromHref.date >= fromText.date
          ? fromHref.date
          : fromText.date
        : (fromHref.date ?? fromText.date);
    candidates.push({ url: safe, year, date });
  });

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => {
    const yearDiff = (b.year ?? -1) - (a.year ?? -1);
    if (yearDiff !== 0) return yearDiff;
    const dateA = a.date ?? '';
    const dateB = b.date ?? '';
    if (dateA !== dateB) return dateB.localeCompare(dateA);
    return a.url.localeCompare(b.url);
  });
  return candidates[0] ?? null;
}

// --- Term-end parsing & statutory California resolution ---

const MONTHS: Readonly<Record<string, number>> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

/** Computes the Nth occurrence (1-indexed) of `weekday` (0=Sun..5=Fri..6=Sat) in `year`-`month` (1..12). */
export function nthWeekdayOfMonth(
  year: number,
  month: number,
  weekday: number,
  nth: number,
): string {
  const firstDow = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
  const offset = (weekday - firstDow + 7) % 7;
  const day = 1 + offset + (nth - 1) * 7;
  return `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

/**
 * Resolves a bare 4-digit year in California to its statutory December turnover date:
 * - school districts: 2nd Friday in December (Cal. Educ. Code § 5017; e.g. 2026-12-11)
 * - special districts: 1st Friday in December (Cal. Elec. Code § 10554; e.g. 2026-12-04)
 * - other CA municipal bare year 2026: 2nd Friday in December (2026-12-11)
 */
function resolveStatutoryBareYear(
  yearStr: string,
  state?: string,
  unitKind?: DirectoryUnitKind | null,
  termEndDay?: string | null,
): string {
  const year = Number(yearStr);
  if (termEndDay !== undefined && termEndDay !== null && termEndDay !== '') {
    return resolveBareYearTermEndIso(year, state, unitKind, termEndDay) ?? yearStr;
  }
  if (state === 'CA') {
    if (unitKind === 'school_district') return nthWeekdayOfMonth(year, 12, 5, 2);
    if (unitKind === 'special_district') return nthWeekdayOfMonth(year, 12, 5, 1);
    if (year === 2026) return nthWeekdayOfMonth(year, 12, 5, 2);
  }
  if (state === 'MN' && (unitKind === 'township' || unitKind === 'town' || unitKind === 'city')) {
    return resolveBareYearTermEndIso(year, state, unitKind, termEndDay) ?? yearStr;
  }
  if (
    state === 'IL' &&
    (unitKind === 'township' ||
      unitKind === 'city' ||
      unitKind === 'village' ||
      unitKind === 'town' ||
      unitKind === 'municipality' ||
      unitKind === 'school_district' ||
      unitKind === 'special_district')
  ) {
    return resolveBareYearTermEndIso(year, state, unitKind, termEndDay) ?? yearStr;
  }
  return yearStr;
}

/**
 * Parses a term-end date from text, supporting ISO dates, `M/D/YYYY`, `MM/YYYY` (such as `11/2024`),
 * named months (`December 11, 2026`, `November 2024`), `YYYY-YYYY` ranges, and bare years.
 */
export function parseCountyTermEnd(
  raw: string | null | undefined,
  context: {
    readonly state?: string | undefined;
    readonly unitKind?: DirectoryUnitKind | null | undefined;
    readonly termEndDay?: string | null | undefined;
  } = {},
): string | null {
  if (!raw) return null;
  const text = words(
    raw.replace(
      /\b(?:appt(?:'?d)?|appointed|elected|sworn|since)\s+(?:on\s+)?(?:\d{1,2}\/\d{1,2}\/20\d\d|\d{1,2}\/20\d\d|20\d\d)\b/giu,
      ' ',
    ),
  );
  if (text === '') return null;

  const isoFull = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (isoFull?.[0] !== undefined && normalizeTermEndIso(isoFull[0]) !== null) {
    return isoFull[0];
  }

  const slashMdy = /\b(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-](20\d{2})\b/u.exec(text);
  if (slashMdy?.[1] !== undefined && slashMdy[2] !== undefined && slashMdy[3] !== undefined) {
    const iso = `${slashMdy[3]}-${slashMdy[1].padStart(2, '0')}-${slashMdy[2].padStart(2, '0')}`;
    if (normalizeTermEndIso(iso) !== null) return iso;
  }

  const slashMdyShort =
    /(?:^|[\s.(])(0?[1-9]|1[0-2])[/-](0?[1-9]|[12]\d|3[01])[/-](2\d|3\d)(?:$|[\s.)*,])/u.exec(text);
  if (
    slashMdyShort?.[1] !== undefined &&
    slashMdyShort[2] !== undefined &&
    slashMdyShort[3] !== undefined
  ) {
    const iso = `20${slashMdyShort[3]}-${slashMdyShort[1].padStart(2, '0')}-${slashMdyShort[2].padStart(2, '0')}`;
    if (normalizeTermEndIso(iso) !== null) return iso;
  }

  const slashMy = /\b(0?[1-9]|1[0-2])\/(20\d{2})\b/u.exec(text);
  if (slashMy?.[1] !== undefined && slashMy[2] !== undefined) {
    return `${slashMy[2]}-${slashMy[1].padStart(2, '0')}`;
  }

  const slashMyShort = /(?:^|[\s.(])(0?[1-9]|1[0-2])\/([1-3]\d)(?:$|[\s.)])/u.exec(text);
  if (slashMyShort?.[1] !== undefined && slashMyShort[2] !== undefined) {
    return `20${slashMyShort[2]}-${slashMyShort[1].padStart(2, '0')}`;
  }

  const electedTermLen =
    /\b(two|three|four|five|six|2|3|4|5|6)\s+years?\s*\/\s*(?:[A-Za-z]+\.?\s+)?(20\d{2})\b/iu.exec(
      text,
    );
  if (electedTermLen?.[1] !== undefined && electedTermLen[2] !== undefined) {
    const lenMap: Readonly<Record<string, number>> = {
      two: 2,
      three: 3,
      four: 4,
      five: 5,
      six: 6,
    };
    const key = electedTermLen[1].toLowerCase();
    const len = lenMap[key] ?? Number(key);
    const elected = Number(electedTermLen[2]);
    if (Number.isInteger(len) && Number.isInteger(elected)) {
      return `${String(elected + len)}-12-31`;
    }
  }

  const namedFull =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedFull?.[1] !== undefined && namedFull[2] !== undefined && namedFull[3] !== undefined) {
    const month = MONTHS[namedFull[1].toLowerCase()];
    const day = Number(namedFull[2]);
    if (month !== undefined && day >= 1 && day <= 31) {
      const iso = `${namedFull[3]}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (normalizeTermEndIso(iso) !== null) return iso;
    }
  }

  const namedMy =
    /\b(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(20\d{2})\b/iu.exec(
      text,
    );
  if (namedMy?.[1] !== undefined && namedMy[2] !== undefined) {
    const month = MONTHS[namedMy[1].toLowerCase()];
    if (month !== undefined) {
      return `${namedMy[2]}-${String(month).padStart(2, '0')}`;
    }
  }

  const range = /\b20\d{2}\s*[-–—]\s*(20\d{2})\b/u.exec(text);
  if (range?.[1] !== undefined) {
    return resolveStatutoryBareYear(range[1], context.state, context.unitKind, context.termEndDay);
  }

  const explicitYear =
    /\b(?:term\s+(?:ends?|ending|exp(?:ired|ires?)?\.?)|expires?|expired|exp\.?|until|thru|through|next\s+election)\s*:?\s*(20\d{2})\b/iu.exec(
      text,
    );
  if (explicitYear?.[1] !== undefined) {
    return resolveStatutoryBareYear(
      explicitYear[1],
      context.state,
      context.unitKind,
      context.termEndDay,
    );
  }

  const bareYears = [...text.matchAll(/\b(20[2-3]\d)\b/gu)]
    .map((m) => m[1])
    .filter((y): y is string => y !== undefined);
  const lastBareYear = bareYears.at(-1);
  if (lastBareYear !== undefined) {
    return resolveStatutoryBareYear(
      lastBareYear,
      context.state,
      context.unitKind,
      context.termEndDay,
    );
  }

  return null;
}

/** Extracts an edition/revision date printed in a directory header (`Revised: 04/18/2024`, etc.). */
export function extractEditionDateFromText(rawText: string): string | null {
  const head = rawText.slice(0, 1500);
  const pattern =
    /\b(?:revised|updated|as\s+of|edition|published|effective|printed|last\s+updated|rev\.?)\s*:?\s*([A-Za-z]+\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2})\b/iu;
  const match = pattern.exec(head);
  if (match?.[1] === undefined) return null;
  return parseCountyTermEnd(match[1]);
}

// --- Place-name refusal, hired firms, and unit/office classification ---

const UNIT_SUFFIX_RE =
  /\s+(?:unified\s+school\s+district|union\s+elementary\s+school\s+district|union\s+school\s+district|elementary\s+school\s+district|high\s+school\s+district|joint\s+unified\s+school\s+district|community\s+college\s+district|school\s+district|community\s+services\s+district|fire\s+protection\s+district|irrigation\s+district|water\s+district|sanitary\s+district|recreation\s+(?:and|&)\s+park\s+district|recreation\s+district|hospital\s+district|healthcare\s+district|cemetery\s+district|drainage\s+district|reclamation\s+district|municipal\s+utility\s+district|public\s+utility\s+district|township|twp\.?|borough|village|city|town|county|cdp)$/iu;

const UNIT_PREFIX_RE = /^(?:city|town|village|borough|township)\s+of\s+/iu;

/** Normalizes a place or jurisdiction name into a canonical lowercase key for matching/refusal. */
export function normalizePlaceKey(raw: string): string {
  return words(raw)
    .replace(UNIT_PREFIX_RE, '')
    .replace(UNIT_SUFFIX_RE, '')
    .replace(/[,.:;]+$/u, '')
    .toLowerCase()
    .trim();
}

const EXCLUDED_CENSUS_UNIT_RE =
  /\b(?:pension|retirement|authority|authorities|housing\s+authority|redevelopment\s+agency|redevelopment\s+authority|industrial\s+development|parking\s+authority|finance\s+authority)\b/iu;

/** True when a Census unit is a pension plan or appointed authority excluded from missing-place checks. */
export function isExcludedCensusUnit(name: string): boolean {
  return EXCLUDED_CENSUS_UNIT_RE.test(name);
}

const NON_PERSON_PLACE_WORD_RE =
  /\b(?:district|township|twp\.?|borough|village|city|town|county|school|unified|elementary|water|irrigation|fire|hospital|sanitary|sewer|cemetery|recreation|reclamation|drainage|levee|community\s+services|authority|commission|board|council|(?:city|town|village|borough|municipal|community|fire)\s+hall|municipal|pension|retirement|complex|courthouse|department|office|precinct|ward|division|region|zone|area|even\s+year\s+law|dog\s+control|animal\s+control|building\s+inspector|code\s+enforcement|vital\s+statistics|behavioral\s+health|land\s+use|office\s+hours)\b/iu;

const NON_PERSON_DESK_TOKENS: ReadonlySet<string> = new Set([
  'dog',
  'animal',
  'control',
  'inspector',
  'statistics',
  'behavioral',
  'registrar',
  'land',
  'use',
  'meeting',
  'meetings',
  'hours',
  'even',
  'year',
  'law',
  'building',
  'code',
  'enforcement',
  'vital',
  'bookkeeper',
  'historian',
  'warden',
  'assessor',
  'deputy',
  'clerk',
  'supervisor',
  'attorney',
  'engineer',
  'secretary',
  'director',
  'manager',
  'health',
  'officer',
  'zoning',
  'planning',
  'vacant',
  'open',
  'appointed',
  'term',
  'expires',
  'expired',
]);

function isAllDeskOrStaffWords(candidate: string): boolean {
  const tokens = words(candidate)
    .toLowerCase()
    .split(/[^a-z]+/u)
    .filter((t) => t !== '');
  return tokens.length > 0 && tokens.every((t) => NON_PERSON_DESK_TOKENS.has(t));
}

const HIRED_FIRM_RE =
  /\b(?:llc|l\.l\.c\.?|llp|l\.l\.p\.?|p\.c\.?|p\.a\.?|cpa|c\.p\.a\.?|inc\.?|corp\.?|corporation|company|co\.|associates?|assoc\.?|partners?|group|services|solutions|consulting|consultants?|agency|bureau|collections?|berkheimer|keystone\s+collections|hab-?eit|jordan\s+tax|maher\s+duessel|turnley|auditing|accounting|tax\s+service|law\s+office|attorneys?\s+at\s+law|firm|management|advisors?)\b|&\s*(?:co\.?|associates?|sons?|partners?)\b/iu;

/** True when `raw` names a hired firm, CPA partnership, or commercial tax collection company. */
export function isHiredFirm(raw: string): boolean {
  return HIRED_FIRM_RE.test(words(raw));
}

/** True when `candidate` matches a known place/jurisdiction name or carries jurisdiction words. */
export function isPlaceOrJurisdictionName(
  candidate: string,
  placeNames: ReadonlySet<string>,
): boolean {
  const cleaned = words(candidate);
  if (cleaned === '') return false;
  if (NON_PERSON_PLACE_WORD_RE.test(cleaned)) return true;
  if (isAllDeskOrStaffWords(cleaned)) return true;
  const fullLower = cleaned.toLowerCase();
  if (placeNames.has(fullLower)) return true;
  const normalized = normalizePlaceKey(cleaned);
  return normalized !== '' && placeNames.has(normalized);
}

export type ExpectedCensusPlace = {
  readonly name: string;
  readonly kind: DirectoryUnitKind;
};

/** Builds both the place-name refusal set and expected Census unit list from jurisdictions. */
export function buildCountyPlaceIndex(
  entry: Pick<CountyLocalDirectoryEntry, 'state' | 'county' | 'county_geoid' | 'expected_kinds'>,
  units: readonly CountyScopedJurisdiction[] = [],
  extraPlaceNames: readonly string[] = [],
  extraCensusPlaces: readonly ExpectedCensusPlace[] = [],
): {
  readonly placeNames: Set<string>;
  readonly expectedPlaces: ExpectedCensusPlace[];
} {
  const placeNames = new Set<string>();
  const addPlace = (raw: string) => {
    const clean = words(raw);
    if (clean === '') return;
    placeNames.add(clean.toLowerCase());
    const norm = normalizePlaceKey(clean);
    if (norm !== '') placeNames.add(norm);
  };

  addPlace(entry.county);
  addPlace(`${entry.county} County`);
  for (const extra of extraPlaceNames) addPlace(extra);

  const expectedKinds = new Set<string>(entry.expected_kinds);
  const expectedPlaces: ExpectedCensusPlace[] = [];
  const seenExpected = new Set<string>();

  const stateUnits = units.filter((u) => u.state === entry.state && u.census_active);
  for (const u of stateUnits) {
    addPlace(u.name);
    if (isExcludedCensusUnit(u.name)) continue;
    let mappedKind = mapJurisdictionKind(u.kind);
    if (mappedKind === 'township' && !expectedKinds.has('township') && expectedKinds.has('town')) {
      mappedKind = 'town';
    } else if (
      mappedKind === 'city' &&
      /\bvillage\b/iu.test(u.name) &&
      expectedKinds.has('village')
    ) {
      mappedKind = 'village';
    }
    if (mappedKind === null || !expectedKinds.has(mappedKind)) continue;
    const inCounty = unitBelongsToCounty(u, entry.county_geoid);
    if (!inCounty) continue;
    const norm = normalizePlaceKey(u.name);
    const dedupKey = `${mappedKind}|${norm}`;
    if (seenExpected.has(dedupKey)) continue;
    seenExpected.add(dedupKey);
    expectedPlaces.push({ name: normalizeCase(words(u.name)), kind: mappedKind });
  }

  for (const place of extraCensusPlaces) {
    addPlace(place.name);
    if (isExcludedCensusUnit(place.name)) continue;
    if (!expectedKinds.has(place.kind)) continue;
    const norm = normalizePlaceKey(place.name);
    const dedupKey = `${place.kind}|${norm}`;
    if (seenExpected.has(dedupKey)) continue;
    seenExpected.add(dedupKey);
    expectedPlaces.push(place);
  }

  return { placeNames, expectedPlaces };
}

function mapJurisdictionKind(kind: string): DirectoryUnitKind | null {
  switch (kind) {
    case 'city':
    case 'town':
    case 'village':
    case 'township':
    case 'borough':
    case 'municipality':
    case 'school_district':
    case 'special_district':
      return kind;
    default:
      return null;
  }
}

// --- County-scoped printed-body-name to Census unit alias table ---

let cachedUnitAliases: readonly CountyDirectoryUnitAliasEntry[] | null = null;

function unitAliasesCache(): readonly CountyDirectoryUnitAliasEntry[] {
  if (cachedUnitAliases === null) {
    cachedUnitAliases = loadCountyDirectoryUnitAliasesSync();
  }
  return cachedUnitAliases;
}

/** Returns configured county-scoped printed-name to Census unit aliases, optionally filtered. */
export function countyDirectoryUnitAliases(
  state?: string,
  countyGeoid?: string,
): readonly CountyDirectoryUnitAliasEntry[] {
  const all = unitAliasesCache();
  return all.filter((entry) => {
    if (state !== undefined && entry.state !== state.toUpperCase()) return false;
    if (countyGeoid !== undefined && entry.county_geoid !== countyGeoid) return false;
    return true;
  });
}

const MUNICIPAL_MATCH_KINDS: ReadonlySet<DirectoryUnitKind> = new Set([
  'city',
  'town',
  'village',
  'township',
  'borough',
  'municipality',
]);

/**
 * True when two unit kinds may match the same Census government unit.
 * Strictly isolates school districts and special districts from municipalities (cities, towns,
 * villages, townships, boroughs) so a school or water district never joins a town of the same name.
 */
export function areUnitKindsCompatibleForMatch(
  a: DirectoryUnitKind | null,
  b: DirectoryUnitKind | null,
): boolean {
  if (a === null || b === null) return false;
  if (a === b) return true;
  if (a === 'school_district' || b === 'school_district') return false;
  if (a === 'special_district' || b === 'special_district') return false;
  if (a === 'county' || b === 'county') return false;
  if (a === 'municipality' && MUNICIPAL_MATCH_KINDS.has(b)) return true;
  if (b === 'municipality' && MUNICIPAL_MATCH_KINDS.has(a)) return true;
  return false;
}

/**
 * Normalizes a printed directory body heading for county-scoped alias and Census matching:
 * strips Oregon trailing district/zone suffixes (e.g. `, 5R`, `, Zone 6`), removes trailing
 * board/office boilerplate (`Board of Commissioners`, `Town Offices`, `(Landowner)`), expands
 * district abbreviations (`CSD`, `MUD`, `ESD`, `ISD`, `USD`), and normalizes district numbers.
 */
export function normalizePrintedBodyName(raw: string, state?: string): string {
  let text = words(raw)
    .replace(/\s*\((?:landowner|pop\.?|population|est\.?)[^)]*\)\s*/giu, ' ')
    .replace(/\s+board\s+of\s+(?:commissioner\s*s|directors?|trustees?)\b.*$/iu, '')
    .replace(/\s+governing\s+board\b.*$/iu, '')
    .replace(/\s+(?:town|village|city)\s+(?:offices?|hall)\b$/iu, '')
    .replace(/,\s*zone\s+[A-Za-z0-9-]+$/iu, '');

  if (state?.toUpperCase() === 'OR') {
    text = text.replace(/,\s*\d+[A-Za-z]?$/u, '');
  }

  return words(
    text
      .replace(/&/gu, ' and ')
      .replace(/\bcsd\b/giu, 'community services district')
      .replace(/\bmud\b/giu, 'municipal utility district')
      .replace(/\besd\b/giu, 'emergency services district')
      .replace(/\bfpd\b/giu, 'fire protection district')
      .replace(/\brpd\b/giu, 'recreation and park district')
      .replace(/\bisd\b/giu, 'independent school district')
      .replace(/\busd\b/giu, 'unified school district')
      .replace(/\bno\.?\s*0*(\d+)\b/giu, '$1')
      .replace(/#\s*0*(\d+)\b/gu, '$1')
      .replace(/\b0+(\d+)\b/gu, '$1')
      .replace(/[.,:;]+/gu, ' '),
  ).toLowerCase();
}

/**
 * Resolves a printed body heading through the county-scoped alias table, requiring exact state,
 * 5-digit county GEOID, and compatible unit kind (never joining a school or special district to a
 * municipality of the same name).
 */
export function resolveCountyBodyAlias(
  input: {
    readonly state: string;
    readonly countyGeoid: string;
    readonly printedName: string;
    readonly unitKind: DirectoryUnitKind | null;
  },
  aliases: readonly CountyDirectoryUnitAliasEntry[] = unitAliasesCache(),
): CountyDirectoryUnitAliasEntry | null {
  if (input.unitKind === null) return null;
  const st = input.state.toUpperCase();
  const rawLower = words(input.printedName).toLowerCase();
  const norm = normalizePrintedBodyName(input.printedName, st);
  if (rawLower === '' && norm === '') return null;

  for (const alias of aliases) {
    if (alias.state !== st || alias.county_geoid !== input.countyGeoid) continue;
    if (!areUnitKindsCompatibleForMatch(alias.unit_kind, input.unitKind)) continue;
    if (words(alias.printed_name).toLowerCase() === rawLower) return alias;
  }

  for (const alias of aliases) {
    if (alias.state !== st || alias.county_geoid !== input.countyGeoid) continue;
    if (!areUnitKindsCompatibleForMatch(alias.unit_kind, input.unitKind)) continue;
    if (normalizePrintedBodyName(alias.printed_name, st) === norm) return alias;
  }

  return null;
}

export type CountyBodyCensusMatch = {
  readonly censusUnitKey: string;
  readonly censusName: string;
  readonly matchedBy: 'alias' | 'census';
};

/**
 * Matches a printed county directory body to a Census unit within the same county and compatible
 * unit kind, checking the county-scoped alias table first and falling back to normalized same-county
 * Census unit lookup.
 */
export function matchCountyBodyToCensusUnit(
  input: {
    readonly state: string;
    readonly countyGeoid: string;
    readonly printedName: string;
    readonly unitKind: DirectoryUnitKind | null;
  },
  units: readonly CountyScopedJurisdiction[] = [],
  aliases: readonly CountyDirectoryUnitAliasEntry[] = unitAliasesCache(),
): CountyBodyCensusMatch | null {
  if (input.unitKind === null) return null;
  const alias = resolveCountyBodyAlias(input, aliases);
  if (alias !== null) {
    return {
      censusUnitKey: alias.census_unit_key,
      censusName: alias.census_name,
      matchedBy: 'alias',
    };
  }

  const st = input.state.toUpperCase();
  const targetNorm = normalizePrintedBodyName(input.printedName, st);
  const targetPlace = normalizePlaceKey(input.printedName);

  for (const u of units) {
    if (u.state !== st || !u.census_active) continue;
    if (!unitBelongsToCounty(u, input.countyGeoid)) continue;
    const mappedKind = mapJurisdictionKind(u.kind);
    if (!areUnitKindsCompatibleForMatch(mappedKind, input.unitKind)) continue;

    if (normalizePrintedBodyName(u.name, st) === targetNorm) {
      return { censusUnitKey: u.source_key, censusName: u.name, matchedBy: 'census' };
    }
    if (
      MUNICIPAL_MATCH_KINDS.has(input.unitKind) &&
      targetPlace !== '' &&
      normalizePlaceKey(u.name) === targetPlace
    ) {
      return { censusUnitKey: u.source_key, censusName: u.name, matchedBy: 'census' };
    }
  }

  return null;
}

// --- Unit heading classification ---

const SKIP_SECTION_RE =
  /^(?:federal|united\s+states|u\.?s\.?\s+(?:senat|house|rep|congress)|state\s+(?:of\s+|senat|assembly|rep|officer|official|executive)|congressional|legislative|judicial|superior\s+court|court\s+of\s+appeal|supreme\s+court|county\s+(?:central\s+committee|officers?|elected\s+officials|departments?)|elected\s+officials|offices\s+and\s+office\s+holders|table\s+of\s+contents|index|page\s+\d+|municipal\s+advisory\s+council)/iu;

const APPOINTED_AUTHORITY_UNIT_RE =
  /\b(?:municipal\s+authority|water\s+authority|sewer\s+authority|sanitary\s+authority|housing\s+authority|redevelopment\s+authority|parking\s+authority|industrial\s+development\s+authority|planning\s+commission|zoning\s+(?:hearing\s+)?board|advisory\s+(?:council|board|committee)|municipal\s+advisory\s+council|\bmac\b|pension\s+plan|retirement\s+board)\b/iu;

const NON_PUBLIC_SCHOOL_RE =
  /\b(?:private|christian|catholic|lutheran|parochial|baptist|adventist|episcopal|academy|charter\s+school|montessori|preschool|pre-k)\b/iu;

const SCHOOL_DISTRICT_RE =
  /\b(?:unified\s+school\s+district|union\s+elementary\s+school\s+district|union\s+school\s+district|elementary\s+school\s+district|high\s+school\s+district|joint\s+unified\s+school\s+district|intermediate\s+school\s+district|regional\s+educational\s+service\s+(?:district|agency)|school\s+district(?:\s+no\.?\s*\d+)?|area\s+public\s+schools|area\s+community\s+schools|public\s+schools|community\s+schools|area\s+schools|consolidated\s+schools|township\s+schools|community\s+college(?:\s+district)?|board\s+of\s+education|isd|resd|resa|usd|jusd|uhsd)\b|\belementary$/iu;

const SPECIAL_DISTRICT_RE =
  /\b(?:water\s+(?:control\s+|conservation\s+)?district|water\s+agency|fresh\s+water\s+supply\s+district|irrigation\s+district|fire\s+protection\s+district|rural\s+fire\s+(?:protection\s+)?district|fire\s+district|emergency\s+services\s+district|hospital\s+district|medical\s+district|healthcare\s+district|health\s+care\s+district|health\s+district|sanitary\s+district|sewer\s+district|cemetery\s+district|regional\s+park\s+district|recreation\s+(?:and|&)\s+park\s+district|park\s+(?:and|&)\s+recreation\s+district|recreation\s+district|reclamation\s+district|levee\s+(?:improvement\s+)?district|dike\s+(?:and|&)\s+drainage(?:\s+improvement)?\s+district|diking\s+(?:and|&)\s+drainage(?:\s+improvement)?\s+district|drainage\s+(?:and|&)\s+irrigation(?:\s+improvement)?\s+district|consolidated\s+diking\s+district|dike\s+(?:improvement\s+)?district|diking\s+(?:improvement\s+)?district|drainage\s+(?:improvement\s+)?district|sub-?flood\s+control\s+zone|flood\s+control\s+district|watershed(?:\s+district)?|port\s+of\b|port\s+district|harbor\s+district|community\s+services\s+district|services\s+district|public\s+utility\s+district|municipal\s+utility\s+district|utility\s+district|transit\s+district|library\s+district|valley\s+of\s+the\s+tetons\s+library|radio\s*(?:and|&)\s*data\s+district|mosquito\s+(?:abatement|and\s+vector)\s+district|vector\s+control\s+district|resource\s+conservation\s+district|conservation\s+district|soil\s+(?:and|&)\s+water|mud\b|pud\b|csd\b|fpd\b|rpd\b|rcd\b|esd\b|fwsd\b|lid\b)\b/iu;

const STREET_ADDRESS_HEADING_RE =
  /^(?:\d{1,5}\s+[A-Za-z]|p\.?o\.?\s*box\b)|\b(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|boulevard|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|hwy|highway|pkwy|parkway|trl|trail|suite|ste\.?)\b.*\b\d{5}\b|\b\d{1,5}\s+[A-Za-z][A-Za-z.\s]+\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|boulevard|dr(?:ive)?|ln|lane|way|ct|court|pkwy|parkway)\b/iu;

export type ClassifiedUnit =
  | { readonly kind: 'unit'; readonly name: string; readonly unitKind: DirectoryUnitKind }
  | { readonly kind: 'skipped'; readonly reason: string };

function matchesSkipWord(line: string, skipWords: readonly string[]): boolean {
  if (skipWords.length === 0) return false;
  const lower = line.toLowerCase();
  return skipWords.some((word) => {
    const w = word.trim().toLowerCase();
    if (w === '') return false;
    const escaped = w.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
    return new RegExp(`\\b${escaped}\\b`, 'iu').test(lower);
  });
}

/**
 * Classifies a section heading as a local unit or skipped/non-local section.
 * Explicit municipal forms (`City of Waterford`, `Borough of Ohioville`, `Township of Brighton`)
 * are matched BEFORE special-district keywords so names like `Waterford` never misclassify as water districts.
 */
const HEADING_SUBDIVISION_SUFFIX_RE =
  /,\s*((?:trustee\s+)?area\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[ivx]{1,4}|[a-z])|division\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[ivx]{1,4}|[a-z])|district\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[ivx]{1,4}|[a-z])|ward\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[ivx]{1,4}|[a-z])|zone\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[ivx]{1,4}|[a-z]))\s*$/iu;

export function classifyUnitHeading(
  raw: string,
  skipWords: readonly string[] = [],
): ClassifiedUnit | null {
  const text = words(raw)
    .replace(
      /\s*\((?:landowner|pop\.?|population|est\.?|town\s+hall|village\s+hall|city\s+hall)[^)]*\)\s*/giu,
      ' ',
    )
    .replace(HEADING_SUBDIVISION_SUFFIX_RE, '')
    .replace(/\s+\b(?:meets?|meetings?)\b.*$/iu, '')
    .replace(/\s+board\s+of\s+(?:commissioner\s*s|directors?|trustees?)\s*$/iu, '')
    .replace(/\s+governing\s+board\s*$/iu, '')
    .replace(/[:\-–—•*]+$/u, '')
    .trim();
  if (text === '' || text.length > 140) return null;
  // Never treat a street address (including hospital street addresses) or email/phone line as a unit heading.
  if (
    /^\d{2,}\s+/u.test(text) ||
    STREET_ADDRESS_HEADING_RE.test(text) ||
    /@/u.test(text) ||
    /\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/u.test(text)
  ) {
    return null;
  }

  if (SKIP_SECTION_RE.test(text) || APPOINTED_AUTHORITY_UNIT_RE.test(text)) {
    return { kind: 'skipped', reason: text };
  }

  // 1. Explicit school district headings first (never match city/town namesake or private schools).
  if (SCHOOL_DISTRICT_RE.test(text)) {
    if (
      NON_PUBLIC_SCHOOL_RE.test(text) ||
      (matchesSkipWord(text, skipWords) && /\b(?:county\s+office|superintendent)\b/iu.test(text))
    ) {
      return { kind: 'skipped', reason: text };
    }
    return { kind: 'unit', name: normalizeCase(text), unitKind: 'school_district' };
  }

  const NON_PLACE_UNIT_NAME_RE =
    /^(?:general\s+law|home\s+rule|charter|fourth\s+class|fifth\s+class|incorporated|unincorporated|local|municipal|regular|special|annual|monthly)$/iu;

  // 2. Explicit municipal prefixes (`City of Waterford`, `Charter Township of Bloomfield`, `Town of Paradise`, `Borough of Ohioville`).
  const prefixText = text
    .replace(/,\s*[A-Z]{2}\s*$/u, '')
    .replace(/\s*[-–—]\s*(?:20\d{2}|(?:elected\s+)?officials)\s*$/iu, '')
    .replace(/\s+(?:elected\s+)?officials\s*$/iu, '')
    .replace(/\s*\(\s*20\d{2}\s*\)\s*$/u, '')
    .trim();
  const prefix = !SPECIAL_DISTRICT_RE.test(prefixText)
    ? /^(?:charter\s+)?(city|town|village|borough|township)\s+of\s+([A-Za-z][A-Za-z .'-]{1,60})$/iu.exec(
        prefixText,
      )
    : null;
  if (prefix?.[1] !== undefined && prefix[2] !== undefined) {
    const kindWord = prefix[1].toLowerCase() as
      'city' | 'town' | 'village' | 'borough' | 'township';
    const placeName = normalizeCase(prefix[2]);
    if (NON_PLACE_UNIT_NAME_RE.test(placeName)) return null;
    return { kind: 'unit', name: placeName, unitKind: kindWord };
  }

  // 2b. Parenthesized municipal kind (`Johnstown (Town)`, `Broadalbin (Village)`, `Johnstown (City)`).
  const parenKind =
    /^([A-Za-z][A-Za-z .'-]{1,60}?)\s*\(\s*(city|town|village|borough|township)\s*\)$/iu.exec(
      prefixText,
    );
  if (parenKind?.[1] !== undefined && parenKind[2] !== undefined) {
    const rawName = parenKind[1].trim();
    if (!NON_PLACE_UNIT_NAME_RE.test(rawName)) {
      const kindWord = parenKind[2].toLowerCase() as
        'city' | 'town' | 'village' | 'borough' | 'township';
      return { kind: 'unit', name: normalizeCase(rawName), unitKind: kindWord };
    }
  }

  // 3. Explicit municipal suffixes (`Brighton Township`, `Waterford City`, `Ohioville Borough`, `Newark Valley Town Offices`).
  const suffix = !SPECIAL_DISTRICT_RE.test(text)
    ? /^([A-Za-z][A-Za-z .'-]{1,60}?)\s+(charter\s+township|township|twp\.?|borough|village|city|town)(?:\s+(?:council|offices?|government|hall|board))?$/iu.exec(
        text,
      )
    : null;
  if (suffix?.[1] !== undefined && suffix[2] !== undefined) {
    const rawName = suffix[1].trim();
    if (
      !NON_PLACE_UNIT_NAME_RE.test(rawName) &&
      !/\b(?:school|water|fire|hospital|sanitary|cemetery|recreation|irrigation|dike|diking|drainage)\b/iu.test(
        rawName,
      )
    ) {
      const kindRaw = suffix[2].toLowerCase();
      const unitKind: DirectoryUnitKind =
        kindRaw.includes('township') || kindRaw.startsWith('twp')
          ? 'township'
          : kindRaw === 'borough'
            ? 'borough'
            : kindRaw === 'village'
              ? 'village'
              : kindRaw === 'city'
                ? 'city'
                : 'town';
      return { kind: 'unit', name: normalizeCase(rawName), unitKind };
    }
  }

  // 3b. Uppercase MN township headings with public-land-survey range numbers (e.g. Steele County
  // `AURORA T105 R19`, `BERLIN (105-20)`, `SOMERSET T106N R20W`).
  const rangeTown =
    /^([A-Z][A-Z .'-]{1,40}?)\s*(?:[-–—(]?\s*(?:T\.?\s*1\d{2}[NS]?\s*[-/]?\s*R\.?\s*\d{1,2}[EW]?|1\d{2}\s*[-/]\s*\d{1,2})\s*\)?)$/u.exec(
      text,
    );
  if (rangeTown?.[1] !== undefined) {
    const placeName = normalizeCase(rangeTown[1].replace(/\s+(?:township|twp\.?)$/iu, '').trim());
    if (placeName !== '' && !NON_PLACE_UNIT_NAME_RE.test(placeName)) {
      return { kind: 'unit', name: placeName, unitKind: 'township' };
    }
  }

  // 4. Special districts (strict word-boundary matching; never triggered by `Waterford`).
  if (SPECIAL_DISTRICT_RE.test(text)) {
    return { kind: 'unit', name: normalizeCase(text), unitKind: 'special_district' };
  }

  if (matchesSkipWord(text, skipWords)) {
    return { kind: 'skipped', reason: text };
  }

  return null;
}

// --- Office heading classification & board closing ---

export type ClassifiedOffice =
  | {
      readonly kind: 'elected';
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly seat: string | null;
      readonly role: string | null;
    }
  | {
      readonly kind: 'closed';
      readonly reason: string;
    };

const APPOINTED_OR_CLOSING_HEADING_RE =
  /\b(?:appointed|appt\.?|contracted|deputy\s+constable|assistant\s+constable|constable\s+review\s+board|wage[- ]tax\s+collector|planning\s+commission|planning\s+board|zoning(?:\s+hearing)?\s+board|zoning\s+(?:administrator|officer)|municipal\s+authority|water\s+authority|sewer\s+authority|water\s+superintendent|sewer\s+superintendent|(?<!highway\s+)(?<!highway\s+dept\.?\s+)superintendent(?!\s+of\s+highways?)|general\s+manager|city\s+manager|town\s+manager|village\s+manager|borough\s+manager|township\s+manager|finance\s+director|solicitor|attorney|counsel|engineer|building\s+inspector|code\s+enforcement|construction\s+(?:code\s+)?official|chief\s+financial\s+officer|cfo|police\s+chief|fire\s+chief|secretary|executive\s+director|administrator|bookkeeper|budget\s+officer|highway\s+clerk|recreation\s+director|youth\s+director|sole\s+assessor|assessment\s+review|vital\s+statistics|land\s+use|behavioral|deputy\s+(?:clerk|treasurer|supervisor|town\s+clerk|village\s+clerk|highway|tax\s+collector|receiver|auditor|assessor|justice|superintendent)|acting\s+(?:town\s+|village\s+)?justice|associate\s+justice|supreme\s+court|court\s+of\s+appeal|appeals?\s+justice|superior\s+court|county\s+judge|family\s+court|surrogate|court\s+clerk|health\s+officer|dog\s+warden|dog\s+control(?:\s+officer)?|animal\s+control(?:\s+officer)?|historian|registrar|sewage\s+enforcement|emergency\s+management|local\s+ema|advisory\s+(?:council|board|committee)|municipal\s+advisory|\bmac\b|central\s+committee|precinct\s+committee|u\.?\s?s\.?\s+(?:senat(?:or|e)|rep(?:resentative)?|house|congress|president)|united\s+states\s+(?:senat(?:or|e)|rep(?:resentative)?|congress|president)|congress(?:man|woman|person)|member\s+of\s+congress|state\s+(?:senat(?:or|e)|rep(?:resentative)?|assembly(?:member|man|woman)?)|(?:lieutenant\s+)?governor)\b/iu;

// Match only real seat/subdivision identifiers (digits, Roman numerals, or single letters),
// never bare office words such as `District Director` or `Area Member`.
const SEAT_LABEL_RE =
  /\b((?:trustee\s+)?area\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}(?:st|nd|rd|th)?[a-z]?|(?:xii|xi|ix|iv|v?i{1,3}|x)|[a-z])|district\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}(?:st|nd|rd|th)?[a-z]?|(?:xii|xi|ix|iv|v?i{1,3}|x)|[a-z])|division\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}(?:st|nd|rd|th)?[a-z]?|(?:xii|xi|ix|iv|v?i{1,3}|x)|[a-z])|ward\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}(?:st|nd|rd|th)?[a-z]?|(?:xii|xi|ix|iv|v?i{1,3}|x)|[a-z])|zone\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}(?:st|nd|rd|th)?[a-z]?|(?:xii|xi|ix|iv|v?i{1,3}|x)|[a-z])|position\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[a-z])|place\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[a-z])|seat\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[a-z])|region\s+(?:no\.?\s*|#\s*)?(?:\d{1,3}[a-z]?|[a-z])|pct\.?\s*\d+|precinct\s+(?:no\.?\s*)?\d+|at[- ]large|no\.?\s*\d+|#\d+)(?=$|[\s,.)\]])/iu;

function extractSeatLabel(text: string): string | null {
  const m = SEAT_LABEL_RE.exec(text);
  if (m?.[1] !== undefined) return words(m[1]);
  const councilNum = /\bcouncil\s+(\d+)\b/iu.exec(text);
  if (councilNum?.[1] !== undefined) return `Position ${councilNum[1]}`;
  return null;
}

/**
 * Classifies an office heading line. Returns `{ kind: 'closed' }` for EVERY appointed, non-elected,
 * or skipped title heading so the parser closes the preceding board section immediately.
 */
export function classifyOfficeHeading(
  raw: string,
  unitKind: DirectoryUnitKind | null,
  skipWords: readonly string[] = [],
  state?: string,
): ClassifiedOffice | null {
  const text = words(raw)
    .replace(/^for\s+/iu, '')
    .replace(/\s+vote\s+for\s+\d+\b.*$/iu, '')
    .replace(/\s*\(\s*\d{1,2}\s*[-]?\s*(?:yr|yrs|year|years)\.?(?:\s+term)?\s*\)\s*$/iu, '')
    .replace(/\s*[-–—]\s*\d{1,2}\s*(?:yr|yrs|year|years)\.?(?:\s+term)?\s*$/iu, '')
    .replace(/[\s.…·_:\-–—•*]+$/u, '')
    .trim();
  if (text === '' || text.length > 140) return null;

  // County board supervisors printed inside a municipal section never belong to a city council.
  if (unitKind === 'city' && /\bcounty\s+(?:board\s+)?supervisors?\b/iu.test(text)) {
    return { kind: 'closed', reason: text };
  }

  // Never misclassify a holder line carrying inline contact data (e.g. `Jane Doe 400 State Route 16`)
  // as a standalone or skip-word office heading.
  if (
    /@/u.test(text) ||
    /\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b|\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/u.test(text) ||
    /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/u.test(text) ||
    /\b(?:p\.?o\.?\s*box|r\.?d\.?\s*#?\d+|r\.?r\.?\s*#?\d+)\b/iu.test(text) ||
    /\b\d{1,5}\s+(?:[NSEW]\.?\s+)?(?:(?:county|state|co\.?|st\.?|ny|us)\s+)?(?:route|rte\.?|rt\.?|hwy|highway)\s*\d+\b/iu.test(
      text,
    ) ||
    STREET_ADDRESS_HEADING_RE.test(text)
  ) {
    return null;
  }

  const seat = extractSeatLabel(text);

  // Elected board officer titles on school and special districts (e.g. `Pct 2, President`,
  // `At-Large, Vice President`, `Pct 3, Secretary/Treasurer`, `Board Secretary`,
  // `Board Vice-Chairman`, `Member, District 1`) unless explicitly excluded by `skipWords`.
  if (
    (unitKind === 'school_district' || unitKind === 'special_district') &&
    !matchesSkipWord(text, skipWords)
  ) {
    const strippedBoardOfficer = text
      .replace(
        /^(?:pct\.?\s*\d+|precinct\s+(?:no\.?\s*)?\d+|at[- ]large|district\s+(?:no\.?\s*)?[A-Za-z0-9-]+)\s*[,–—-]\s*/iu,
        '',
      )
      .replace(
        /\s*[,–—-]\s*(?:pct\.?\s*\d+|precinct\s+(?:no\.?\s*)?\d+|at[- ]large|district\s+(?:no\.?\s*)?[A-Za-z0-9-]+)$/iu,
        '',
      )
      .replace(/^board\s+/iu, '')
      .trim();
    const boardOfficerMatch =
      /^(?:(asst\.?\s+|assistant\s+)?(vice[\s-]+)?(president|chair(?:man|woman|person)?)|secretary(?:\s*\/\s*treasurer)?|asst\.?\s+secretary|assistant\s+secretary|member)$/iu.exec(
        strippedBoardOfficer,
      );
    if (boardOfficerMatch !== null) {
      const role = /^member$/iu.test(strippedBoardOfficer)
        ? null
        : normalizeCase(
            strippedBoardOfficer.replace(/^asst\.?\s+/iu, 'Assistant ').replaceAll('-', ' '),
          );
      return unitKind === 'school_district'
        ? { kind: 'elected', officeTitle: 'Board Member', bodyName: 'School Board', seat, role }
        : {
            kind: 'elected',
            officeTitle: 'Director',
            bodyName: 'Board of Directors',
            seat,
            role,
          };
    }
  }

  // Immediate board closing on any appointed/non-elected heading (e.g. `CLERK: (Appointed)`).
  if (
    APPOINTED_OR_CLOSING_HEADING_RE.test(text) ||
    /\(\s*(?:appointed|appt\.?|contracted|non-?elected)\s*\)/iu.test(text)
  ) {
    return { kind: 'closed', reason: text };
  }

  // Library boards nested inside a township or municipal section are separate from township trustees/councils.
  if (
    unitKind !== 'special_district' &&
    /\blibrary\s+(?:board(?:\s+of\s+trustees)?|trustees?|commission)\b/iu.test(text)
  ) {
    return { kind: 'closed', reason: text };
  }

  // Assessor is elected in Illinois townships (unless contracted/appointed/multi-township) and excluded elsewhere.
  if (
    /^(?:multi[- ]?township\s+)?(?:town|township|village|city|borough)?\s*assessor$/iu.test(text)
  ) {
    if (
      state?.toUpperCase() === 'IL' &&
      unitKind === 'township' &&
      !/\bmulti[- ]?township\b/iu.test(text) &&
      !matchesSkipWord(text, skipWords)
    ) {
      return { kind: 'elected', officeTitle: 'Assessor', bodyName: null, seat: null, role: null };
    }
    return { kind: 'closed', reason: text };
  }

  // Town Board Chair / Chairperson / Chairman (`CDM-14`), plus bare Chair/Chairman/Chairperson/CHM in towns.
  if (
    /^(?:town\s+board\s+chair(?:person|man|woman)?|town\s+chair(?:person|man|woman)?)$/iu.test(
      text,
    ) ||
    ((unitKind === 'town' || unitKind === 'township') &&
      /^(?:(?:board\s+)?chair(?:person|man|woman)?|chm\.?)$/iu.test(text))
  ) {
    return {
      kind: 'elected',
      officeTitle: 'Town Board Chair',
      bodyName: 'Town Board',
      seat,
      role: 'Chair',
    };
  }

  const deputyMayorMatch =
    /^(vice[\s-]+mayor|deputy[\s-]+mayor|mayor\s+pro[\s-]+tem(?:pore)?)\b/iu.exec(text);
  if (deputyMayorMatch?.[1] !== undefined) {
    return {
      kind: 'elected',
      officeTitle: 'Councilmember',
      bodyName: unitKind === 'town' ? 'Town Council' : 'City Council',
      seat,
      role: normalizeCase(deputyMayorMatch[1].replaceAll('-', ' ')),
    };
  }
  if (/^mayor\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Mayor', bodyName: null, seat, role: null };
  }

  if (/^(?:village\s+)?president\b/iu.test(text) && unitKind === 'village') {
    return {
      kind: 'elected',
      officeTitle: 'Village President',
      bodyName: 'Village Board',
      seat,
      role: 'President',
    };
  }

  if (
    (unitKind === 'school_district' || unitKind === 'special_district') &&
    /^(?:asst\.?\s+|assistant\s+)?(?:vice[\s-]+)?president\b/iu.test(text)
  ) {
    const role = /^asst|^assistant/iu.test(text)
      ? 'Assistant Vice President'
      : /vice/iu.test(text)
        ? 'Vice President'
        : 'President';
    return unitKind === 'school_district'
      ? { kind: 'elected', officeTitle: 'Board Member', bodyName: 'School Board', seat, role }
      : { kind: 'elected', officeTitle: 'Director', bodyName: 'Board of Directors', seat, role };
  }

  if (
    unitKind === 'school_district' &&
    /^(?:secretary\s*[-/]\s*treasurer|secretary|treasurer)$/iu.test(text)
  ) {
    const role =
      /secretary/iu.test(text) && /treasurer/iu.test(text)
        ? 'Secretary-Treasurer'
        : /secretary/iu.test(text)
          ? 'Secretary'
          : 'Treasurer';
    return { kind: 'elected', officeTitle: 'Board Member', bodyName: 'School Board', seat, role };
  }

  if (
    (unitKind === 'school_district' || unitKind === 'special_district') &&
    /^members?(?:\s*\([^)]*\))?$/iu.test(text)
  ) {
    return unitKind === 'school_district'
      ? { kind: 'elected', officeTitle: 'Board Member', bodyName: 'School Board', seat, role: null }
      : {
          kind: 'elected',
          officeTitle: 'Director',
          bodyName: 'Board of Directors',
          seat,
          role: null,
        };
  }

  if (
    /\b(?:city\s+council|town\s+council|town\s+board(?:\s+members?)?|borough\s+council|common\s+council|council\s*members?|councilman|councilwoman|councilperson|councilpersons|councilmen|councilwomen|council)\b/iu.test(
      text,
    )
  ) {
    const bodyName =
      unitKind === 'town'
        ? 'Town Council'
        : unitKind === 'borough'
          ? 'Borough Council'
          : unitKind === 'village'
            ? 'Village Council'
            : 'City Council';
    return { kind: 'elected', officeTitle: 'Councilmember', bodyName, seat, role: null };
  }

  if (/\b(?:alderperson|alderman|aldermen|alderwoman|alder)\b/iu.test(text)) {
    return {
      kind: 'elected',
      officeTitle: 'Alderperson',
      bodyName: 'City Council',
      seat,
      role: null,
    };
  }

  if (
    /\b(?:township\s+)?(?:board\s+of\s+)?supervisors?\b/iu.test(text) ||
    ((unitKind === 'town' || unitKind === 'township') &&
      /^(?:supv\.?|sup\.?|super\.?)(?:\s+[A-E1-5])?$/iu.test(text))
  ) {
    const st = state?.toUpperCase();
    const isSingleSeatSupervisor =
      unitKind === 'township' &&
      (st === 'MI' || st === 'IL') &&
      !/\bboard\b|\bsupervisors\b/iu.test(text);
    const bodyName = isSingleSeatSupervisor
      ? null
      : unitKind === 'town'
        ? 'Town Board'
        : 'Board of Supervisors';
    const role = /\bvice[\s-]+chair\b/iu.test(text)
      ? 'Vice Chair'
      : /\b(?:chair(?:person|man|woman)?|chm\.?)\b/iu.test(text)
        ? 'Chair'
        : null;
    return { kind: 'elected', officeTitle: 'Supervisor', bodyName, seat, role };
  }

  if (
    /\b(?:school\s+directors?|governing\s+board\s+members?|school\s+board\s+members?|board\s+of\s+education)\b/iu.test(
      text,
    )
  ) {
    return {
      kind: 'elected',
      officeTitle: unitKind === 'school_district' ? 'Board Member' : 'School Director',
      bodyName: 'School Board',
      seat,
      role: null,
    };
  }

  if (
    /\b(?:superintendent\s+of\s+highways?|supt\.?\s+(?:of\s+)?highways?|highway\s+(?:dept\.?\s+)?superintendent|highway\s+supt\.?|hwy\.?\s+(?:superintendent|supt\.?)|highway\s+commissioner|highway\s+comm\.?|hwy\.?\s+commis?sioner|road\s+commissioner|road\s+commis?sion|road\s+comm\.?|rd\.?\s+commissioner)\b/iu.test(
      text,
    )
  ) {
    const isIlHighwayCommissioner =
      state?.toUpperCase() === 'IL' && /\b(?:highway|hwy\.?|road|rd\.?)\s+comm/iu.test(text);
    return {
      kind: 'elected',
      officeTitle: isIlHighwayCommissioner ? 'Highway Commissioner' : 'Highway Superintendent',
      bodyName: null,
      seat,
      role: null,
    };
  }

  if (
    /\b(?:board\s+members?|board\s+of\s+trustees|board\s+of\s+directors|trustees?|directors?|commissioners?)\b/iu.test(
      text,
    )
  ) {
    if (unitKind === 'school_district') {
      return {
        kind: 'elected',
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        seat,
        role: null,
      };
    }
    if (unitKind === 'special_district') {
      const isCommissioner = /\bcommissioner\b/iu.test(text);
      return {
        kind: 'elected',
        officeTitle: isCommissioner ? 'Commissioner' : 'Director',
        bodyName: 'Board of Directors',
        seat,
        role: null,
      };
    }
    if (unitKind === 'city' && /\bcommissioners?\b/iu.test(text)) {
      return {
        kind: 'elected',
        officeTitle: 'Commissioner',
        bodyName: 'City Commission',
        seat,
        role: null,
      };
    }
    if (unitKind === 'village') {
      return {
        kind: 'elected',
        officeTitle: 'Trustee',
        bodyName: 'Village Board',
        seat,
        role: null,
      };
    }
    if (unitKind === 'town' || unitKind === 'township') {
      return {
        kind: 'elected',
        officeTitle: 'Trustee',
        bodyName: unitKind === 'town' ? 'Town Board' : 'Township Board',
        seat,
        role: null,
      };
    }
    return {
      kind: 'elected',
      officeTitle: 'Board Member',
      bodyName: 'Board',
      seat,
      role: null,
    };
  }

  if (/^(?:town|village|city|borough|township)?\s*clerk\s*[-/]\s*treasurer$/iu.test(text)) {
    if (state?.toUpperCase() === 'MN' && unitKind === 'city') {
      return { kind: 'closed', reason: text };
    }
    return { kind: 'elected', officeTitle: 'Clerk-Treasurer', bodyName: null, seat, role: null };
  }
  if (
    /^(?:town|village|city|borough|township)?\s*clerk(?:\s*[-/]\s*(?:tax\s+)?collector)?$/iu.test(
      text,
    )
  ) {
    if (state?.toUpperCase() === 'MN' && unitKind === 'city') {
      return { kind: 'closed', reason: text };
    }
    return { kind: 'elected', officeTitle: 'Clerk', bodyName: null, seat, role: null };
  }
  if (/^(?:town|village|city|borough|township)?\s*(?:treasurer|treas\.?)$/iu.test(text)) {
    if (state?.toUpperCase() === 'MN' && unitKind === 'city') {
      return { kind: 'closed', reason: text };
    }
    return { kind: 'elected', officeTitle: 'Treasurer', bodyName: null, seat, role: null };
  }
  if (
    /\b(?:tax\s+collector|collector\s+of\s+taxes|receiver\s+of\s+taxes)\b/iu.test(text) ||
    (unitKind === 'town' && /^(?:town\s+)?collector$/iu.test(text))
  ) {
    return { kind: 'elected', officeTitle: 'Tax Collector', bodyName: null, seat, role: null };
  }
  if (/\bauditors?\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Auditor', bodyName: null, seat, role: null };
  }
  if (/\bvillage\s+justices?\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Village Justice', bodyName: null, seat, role: null };
  }
  if (
    /\btown\s+justices?\b/iu.test(text) ||
    ((unitKind === 'town' || unitKind === 'village') && /^justices?$/iu.test(text))
  ) {
    return {
      kind: 'elected',
      officeTitle: unitKind === 'village' ? 'Village Justice' : 'Town Justice',
      bodyName: null,
      seat,
      role: null,
    };
  }
  if (
    /\b(?:township\s+)?committee(?:\s+members?)?\b|\bcommittee(?:man|woman|person)\b/iu.test(text)
  ) {
    return {
      kind: 'elected',
      officeTitle: 'Township Committee Member',
      bodyName: 'Township Committee',
      seat,
      role: null,
    };
  }

  if (/\b(?:(?:borough|township|city|ward|high)\s+)?constables?\b/iu.test(text)) {
    const role = /\bhigh\s+constable\b/iu.test(text) ? 'High Constable' : null;
    return { kind: 'elected', officeTitle: 'Constable', bodyName: null, seat, role };
  }

  if (/^(?:city\s+|borough\s+|township\s+)?controller$/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Controller', bodyName: null, seat, role: null };
  }

  if (/\btown\s+justice\b/iu.test(text)) {
    return { kind: 'elected', officeTitle: 'Town Justice', bodyName: null, seat, role: null };
  }

  // Check seat-only sub-headings inside an already-known board unit (e.g. `Trustee Area 5`, `Place 1 At-Large`).
  if (
    seat !== null &&
    /^(?:trustee\s+area|area|district|division|ward|zone|position|place|seat)\s+[A-Za-z0-9-]+(?:\s+at[- ]large)?$/iu.test(
      text,
    )
  ) {
    if (unitKind === 'school_district') {
      return {
        kind: 'elected',
        officeTitle: 'Board Member',
        bodyName: 'School Board',
        seat,
        role: null,
      };
    }
    if (unitKind === 'special_district') {
      return {
        kind: 'elected',
        officeTitle: 'Director',
        bodyName: 'Board of Directors',
        seat,
        role: null,
      };
    }
    return {
      kind: 'elected',
      officeTitle: 'Councilmember',
      bodyName: unitKind === 'town' ? 'Town Council' : 'City Council',
      seat,
      role: null,
    };
  }

  if (matchesSkipWord(text, skipWords)) {
    return { kind: 'closed', reason: text };
  }

  return null;
}

// --- Contact stripping & candidate name parsing ---

const INLINE_CONTACT_CUT_RE =
  /(?:\.{3,}|\b(?:p\.?o\.?\s*box|box\s+\d+|r\.?d\.?\s*#?\d+|r\.?r\.?\s*#?\d+|h\.?c\.?\s*#?\d+|cell|home|tel|phone|fax|email|e-mail|office|work|mailing|address|voter\s*(?:id|no\.?|#|number))\s*:?|\(\s*[HBCW]\s*\)|\b[HWC]\s*:\s*|\bNY\d{6,}\b|\b\d{6,}\b|\s*\/\s*(?:\(?\d{3}\)?[-.\s/]?)?\d{3}[-.\s]\d{4}\b|\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b|\b\d{3}[-.)/]\s*\d{3}[-.]\d{4}\b|\S+@\S+|\b\d{1,5}\s+(?:[NSEW]\.?\s+)?(?:(?:county|state|co\.?|st\.?|ny|us)\s+)?(?:route|rte\.?|rt\.?|hwy|highway)\s*\d+\b|\b\d{1,5}\s+[A-Za-z][A-Za-z.\s]+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|boulevard|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|hwy|highway|pkwy|parkway|trl|trail|ter(?:race)?|tpke|turnpike|ext(?:ension)?|loop|sq(?:uare)?)\b|\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b)/iu;

/**
 * Extracts term end and party before dropping all trailing contact data (addresses, phones, emails,
 * dot leaders, brackets) from a holder line.
 */
export function extractHolderLineFields(
  raw: string,
  opts: {
    readonly state?: string;
    readonly unitKind?: DirectoryUnitKind | null;
    readonly termEndDay?: string | null;
    readonly nameOrder?: 'first_last' | 'last_first';
  } = {},
): {
  readonly nameText: string;
  readonly termEnd: string | null;
  readonly party: string | null;
  readonly selection: 'elected' | 'appointed';
} {
  const partyMatch =
    /[([ ]\s*([RDILC]|Rep\.?|Dem\.?|Ind\.?)\s*[)\]]|\b(Republican|Democratic|Democrat)\b|(?:,\s*|\s+)([RDILC])(?=\s*,?\s*(?:19[5-9]\d|20[0-3]\d)\b)/iu.exec(
      raw,
    );
  const party = normalizeParty(partyMatch?.[1] ?? partyMatch?.[2] ?? partyMatch?.[3] ?? null);
  const selection: 'elected' | 'appointed' = /\b(?:appointed|appt\.?)\b/iu.test(raw)
    ? 'appointed'
    : 'elected';

  // Extract term end before stripping trailing digits/addresses.
  // Strip phone numbers, voter numbers, and 5-digit ZIP codes first so they never look like years.
  const withoutPhoneZip = raw
    .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b/gu, ' ')
    .replace(/\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/gu, ' ')
    .replace(/\b(?:NY\d{6,}|\d{5,}(?:-\d{4})?)\b/gu, ' ')
    .replace(/^\d{1,5}\s+[A-Za-z]/u, ' ');
  const termEnd = parseCountyTermEnd(withoutPhoneZip, {
    state: opts.state,
    unitKind: opts.unitKind,
    termEndDay: opts.termEndDay,
  });

  // Cut everything from the first contact token, dot leader, email, or bracketed note onward.
  let cleaned = raw;
  const cut = INLINE_CONTACT_CUT_RE.exec(cleaned);
  if (cut !== null && cut.index > 0) {
    cleaned = cleaned.slice(0, cut.index);
  } else if (cut !== null && cut.index === 0) {
    cleaned = '';
  }

  cleaned = cleaned
    .replace(/\bTerm\s+of\b.*$/iu, ' ')
    .replace(/\bEven\s+Year\s+Law\b.*$/iu, ' ')
    .replace(
      /\b(?:term\s+(?:ends?|ending|exp(?:ired|ires?)?\.?)|expires?|expired|exp\.?|until|thru|through)(?::\s*|\s+)(?:[A-Za-z]+\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|20\d{2})/giu,
      ' ',
    )
    .replace(/(?:,\s*|\s+)[RDILC](?=\s*,?\s*(?:19[5-9]\d|20[0-3]\d)\b)/giu, ' ')
    .replace(/\b(?:19|20)\d{2}\s*[-–—]\s*(?:19|20)\d{2}\b/gu, ' ')
    .replace(/\b\d{1,2}[/-]\d{1,2}[/-](?:20)?\d{2}\b/gu, ' ')
    .replace(/\b(?:0?[1-9]|1[0-2])\/20\d{2}\b/gu, ' ')
    .replace(/\b20\d{2}-\d{2}-\d{2}\b/gu, ' ')
    .replace(/\b(?:19[5-9]\d|20[0-3]\d)\b/gu, ' ')
    .replace(/\[[^\]]*\]/gu, ' ')
    .replace(
      /\(\s*(?:[RDILCN]|Rep\.?|Dem\.?|Ind\.?|Appointed|Appt\.?[^)]*|Elected|Chair(?:man|person)?|Vice\s+Chair|President|Vice\s+President|Mayor|Trustee|Director|Member|\d{4}|\d{1,2}\/\d{4})\s*\)/giu,
      ' ',
    )
    .replace(
      /\b(?:Republican|Democratic|Democrat|Nonpartisan|Appointed|Elected|Incumbent)\b/giu,
      ' ',
    )
    .replace(
      /,\s*(?:President|Vice\s+President|Chair(?:man|person)?|Vice\s+Chair|Mayor|Clerk|Treasurer|Member|Director|Trustee|Supervisor)\b.*$/iu,
      '',
    )
    .replace(/\s*[-–—|,•*([/\s]+\s*$/u, '')
    .replace(/^\s*[-–—|,•*/]+\s*/u, '')
    .replace(/(?:\s+P\.O\.?$|(?<=[\p{Ll}])\s+PO$|\s+P\s+O$)/u, '');

  cleaned = words(cleaned);

  if (opts.nameOrder === 'last_first' && cleaned.includes(',')) {
    const parts = cleaned.split(',').map((p) => words(p));
    if (
      parts.length === 2 &&
      parts[0] !== undefined &&
      parts[1] !== undefined &&
      parts[0] !== '' &&
      parts[1] !== '' &&
      !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(parts[1])
    ) {
      cleaned = `${parts[1]} ${parts[0]}`;
    }
  }

  return { nameText: cleaned, termEnd, party, selection };
}

const OFFICE_TITLE_AS_PERSON_RE =
  /^(?:(?:town|township|city|village|county|board|vice|deputy|assistant)\s+)?(?:clerk\s*[-/]\s*treasurer|supervisor|trustee|clerk|treasurer|chair(?:man|woman|person)?|assessor|commissioner|auditor|mayor|alder(?:man|woman|person)|council(?:man|woman|member|or)?)(?:\s*[-–—#.,()]*\s*(?:[a-z]|\d{1,2})[.)]?)?$/iu;

/**
 * True when the entire string is an office title (optionally with a single seat letter or
 * number, such as `Supervisor B`, `Trustee 1`, or `Clerk A`) rather than a person's name.
 * Real people whose surname matches a title (such as `Jane Clerk` or `Robert Marshall`) return
 * false because the whole string is not an office title.
 */
export function isOfficeTitleAsPersonName(raw: string): boolean {
  const cleaned = words(raw);
  if (cleaned === '') return false;
  return OFFICE_TITLE_AS_PERSON_RE.test(cleaned);
}

function parseGuardedHolder(
  nameText: string,
  placeNames: ReadonlySet<string>,
  diagnostics: { refusedPlaceNames: string[]; rejectedFirms: string[] },
): HolderName | null {
  if (nameText === '') return null;
  if (isOfficeTitleAsPersonName(nameText)) return null;
  if (isHiredFirm(nameText)) {
    diagnostics.rejectedFirms.push(nameText);
    return null;
  }
  if (isNonPersonDirectoryPhrase(nameText) || isPlaceOrJurisdictionName(nameText, placeNames)) {
    diagnostics.refusedPlaceNames.push(nameText);
    return null;
  }
  const holder = cleanHolderWithNameFallback(nameText);
  if (holder === null) return null;
  if (isOfficeTitleAsPersonName(holder.full)) return null;
  if (isHiredFirm(holder.full)) {
    diagnostics.rejectedFirms.push(holder.full);
    return null;
  }
  if (
    isNonPersonDirectoryPhrase(holder.full) ||
    isPlaceOrJurisdictionName(holder.full, placeNames)
  ) {
    diagnostics.refusedPlaceNames.push(holder.full);
    return null;
  }
  return holder;
}

// --- Guards: Missing Census places in text & over-seat boards ---

export type MissingPlaceAlarm = {
  readonly place: string;
  readonly kind: DirectoryUnitKind;
  readonly precedingUnit: string | null;
};

export type OverSeatAlarm = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind | null;
  readonly officeTitle: string;
  readonly count: number;
  readonly maxSeats: number;
};

export type CountyBoardParseDiagnostics = {
  readonly expectedDistricts: number;
  readonly capturedDistricts: number;
  readonly coverage: number;
  readonly accepted: boolean;
};

export type NySupremeCourtDiagnostics = {
  readonly district: number;
  readonly seatsInLaw: number;
  readonly parsedCount: number;
  readonly accepted: boolean;
  readonly countMismatchAlarm: boolean;
};

export type CountyDirectoryParseDiagnostics = {
  readonly editionDate: string | null;
  readonly refusedPreElectionEdition: boolean;
  readonly heldFutureEdition: boolean;
  readonly turnoverHoldActive: boolean;
  readonly heldTurnoverRows: number;
  readonly expiredTermRows: number;
  readonly refusedPlaceNames: readonly string[];
  readonly rejectedFirms: readonly string[];
  readonly missingPlacesInText: readonly MissingPlaceAlarm[];
  readonly overSeatBodies: readonly OverSeatAlarm[];
  readonly countyBoard: CountyBoardParseDiagnostics | null;
  readonly nySupremeCourt?: NySupremeCourtDiagnostics | null;
  readonly guardFailed: boolean;
};

export type CountyDirectoryParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly diagnostics: CountyDirectoryParseDiagnostics;
};

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&');
}

function findPlaceMentionInLines(
  placeName: string,
  placeKind: DirectoryUnitKind,
  lines: readonly string[],
): number {
  const norm = normalizePlaceKey(placeName);
  if (norm === '' || norm.length < 3) return -1;

  const patterns: RegExp[] = [];
  if (placeKind === 'city') {
    patterns.push(new RegExp(`\\bcity\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+city\\b`, 'iu'));
  } else if (placeKind === 'town') {
    patterns.push(new RegExp(`\\btown\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+town\\b`, 'iu'));
  } else if (placeKind === 'borough') {
    patterns.push(new RegExp(`\\bborough\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+borough\\b`, 'iu'));
  } else if (placeKind === 'village') {
    patterns.push(new RegExp(`\\bvillage\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+village\\b`, 'iu'));
  } else if (placeKind === 'township') {
    patterns.push(new RegExp(`\\btownship\\s+of\\s+${escapeRegExp(norm)}\\b`, 'iu'));
    patterns.push(new RegExp(`\\b${escapeRegExp(norm)}\\s+(?:township|twp\\.?)\\b`, 'iu'));
  }
  patterns.push(
    new RegExp(
      `^\\s*${escapeRegExp(norm)}(?:\\s*[-–—:,(\\[]|\\s+(?:borough|township|twp\\.?|city|town|village)\\b|$)`,
      'iu',
    ),
  );
  patterns.push(new RegExp(`^\\s*${escapeRegExp(placeName)}\\s*$`, 'iu'));

  for (let i = 0; i < lines.length; i++) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;
    // Skip mailing address lines containing ZIP codes or street numbers.
    if (/^\d{1,5}\s+/u.test(line) || /\b[A-Z]{2}\s+\d{5}\b/u.test(line)) continue;
    if (patterns.some((re) => re.test(line))) return i;
  }
  return -1;
}

/**
 * Checks parsed rows against expected Census places in the county and known seat limits.
 * Finds every Census place that stood in the raw text but got zero rows, plus any body exceeding
 * its seat limit, identifying the unit printed immediately before each missing place.
 */
export function evaluateCountyDirectoryGuards(input: {
  readonly state: string;
  readonly lines: readonly string[];
  readonly rows: readonly DirectoryRow[];
  readonly expectedPlaces: readonly ExpectedCensusPlace[];
  readonly seatLimits?: ReadonlyMap<string, number> | undefined;
}): {
  readonly missingPlacesInText: readonly MissingPlaceAlarm[];
  readonly overSeatBodies: readonly OverSeatAlarm[];
} {
  const { state, lines, rows, expectedPlaces, seatLimits } = input;

  // Map each parsed unit's first line occurrence and verify which expected places received rows.
  const rowsByUnitKey = new Map<string, number>();
  for (const row of rows) {
    if (row.holder === null) continue;
    const norm = normalizePlaceKey(row.unit.name);
    const exactKey = `${row.unit.kind ?? ''}|${norm}`;
    rowsByUnitKey.set(exactKey, (rowsByUnitKey.get(exactKey) ?? 0) + 1);
  }

  // Locate heading positions of units that DID get rows so we can report `precedingUnit`.
  const unitHeadingPositions: { readonly lineIndex: number; readonly unitName: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const classified = classifyUnitHeading(lines[i] ?? '');
    if (classified?.kind === 'unit') {
      unitHeadingPositions.push({ lineIndex: i, unitName: classified.name });
    }
  }

  const missingPlacesInText: MissingPlaceAlarm[] = [];
  for (const place of expectedPlaces) {
    if (isExcludedCensusUnit(place.name)) continue;
    const norm = normalizePlaceKey(place.name);
    const hasRows = (rowsByUnitKey.get(`${place.kind}|${norm}`) ?? 0) > 0;
    if (hasRows) continue;

    const lineIdx = findPlaceMentionInLines(place.name, place.kind, lines);
    if (lineIdx < 0) continue;

    let precedingUnit: string | null = null;
    for (const pos of unitHeadingPositions) {
      if (pos.lineIndex < lineIdx && normalizePlaceKey(pos.unitName) !== norm) {
        precedingUnit = pos.unitName;
      }
    }
    missingPlacesInText.push({
      place: place.name,
      kind: place.kind,
      precedingUnit,
    });
  }

  // Check over-seat bodies (explicit seat limits + statutory town board limits like WI <= 5).
  const holdersByBody = new Map<
    string,
    {
      readonly unitName: string;
      readonly unitKind: DirectoryUnitKind | null;
      readonly officeTitle: string;
      readonly names: Set<string>;
    }
  >();
  // Wis. Stat. 60.21(1): Wisconsin town boards combine Chair + Supervisors and never exceed 5 total members.
  const wiTownBoardMembers = new Map<
    string,
    { readonly unitName: string; readonly names: Set<string> }
  >();
  // Minn. Stat. 412.02 / 412.572: Standard Plan Minnesota cities elect 1 Mayor + 4 Councilmembers (5 total).
  const mnCityBoardMembers = new Map<
    string,
    { readonly unitName: string; readonly names: Set<string>; readonly mayors: Set<string> }
  >();
  // 60 ILCS 1/50-5: Illinois townships elect at most 8 holders total (Supervisor, Clerk, Assessor, Highway Commissioner, 4 Trustees).
  const ilTownshipHolders = new Map<
    string,
    { readonly unitName: string; readonly names: Set<string> }
  >();
  for (const row of rows) {
    if (row.holder === null || row.officeTitle === null) continue;
    const normUnit = normalizePlaceKey(row.unit.name);
    const key = `${normUnit}|${row.unit.kind ?? ''}|${row.officeTitle.toLowerCase()}`;
    const group = holdersByBody.get(key) ?? {
      unitName: row.unit.name,
      unitKind: row.unit.kind,
      officeTitle: row.officeTitle,
      names: new Set<string>(),
    };
    group.names.add(row.holder.full.toLowerCase());
    holdersByBody.set(key, group);

    if (state === 'IL' && row.unit.kind === 'township') {
      const twp = ilTownshipHolders.get(normUnit) ?? {
        unitName: row.unit.name,
        names: new Set<string>(),
      };
      twp.names.add(`${row.officeTitle.toLowerCase()}|${row.holder.full.toLowerCase()}`);
      ilTownshipHolders.set(normUnit, twp);
    }

    if (
      state === 'WI' &&
      row.unit.kind === 'town' &&
      (row.bodyName === 'Town Board' ||
        row.officeTitle === 'Town Board Chair' ||
        row.officeTitle === 'Supervisor')
    ) {
      const board = wiTownBoardMembers.get(normUnit) ?? {
        unitName: row.unit.name,
        names: new Set<string>(),
      };
      board.names.add(row.holder.full.toLowerCase());
      wiTownBoardMembers.set(normUnit, board);
    }

    if (
      state === 'MN' &&
      row.unit.kind === 'city' &&
      (row.officeTitle === 'Mayor' ||
        row.officeTitle === 'Councilmember' ||
        row.officeTitle === 'Alderperson' ||
        row.bodyName === 'City Council')
    ) {
      const cityBoard = mnCityBoardMembers.get(normUnit) ?? {
        unitName: row.unit.name,
        names: new Set<string>(),
        mayors: new Set<string>(),
      };
      cityBoard.names.add(row.holder.full.toLowerCase());
      if (row.officeTitle === 'Mayor') {
        cityBoard.mayors.add(row.holder.full.toLowerCase());
      }
      mnCityBoardMembers.set(normUnit, cityBoard);
    }
  }

  const overSeatBodies: OverSeatAlarm[] = [];
  const overSeatSeen = new Set<string>();
  for (const group of holdersByBody.values()) {
    const normUnit = normalizePlaceKey(group.unitName);
    const explicitLimit =
      seatLimits?.get(`${normUnit}|${group.officeTitle.toLowerCase()}`) ??
      seatLimits?.get(normUnit);
    // Statutory board size limits: WI town boards <= 5 (Wis. Stat. 60.21(1));
    // MI township trustees <= 4 (MCL 41.70); MI village trustees <= 6 (MCL 62.1);
    // IL township trustees <= 4 (60 ILCS 1/50-5).
    const statutoryLimit =
      state === 'WI' &&
      group.unitKind === 'town' &&
      (group.officeTitle === 'Supervisor' || group.officeTitle === 'Town Board Chair')
        ? 5
        : state === 'MI' && group.unitKind === 'township' && group.officeTitle === 'Trustee'
          ? 4
          : state === 'MI' && group.unitKind === 'village' && group.officeTitle === 'Trustee'
            ? 6
            : state === 'IL' && group.unitKind === 'township' && group.officeTitle === 'Trustee'
              ? IL_TOWNSHIP_MAX_TRUSTEES
              : undefined;
    const maxSeats = explicitLimit ?? statutoryLimit;
    if (maxSeats !== undefined && group.names.size > maxSeats) {
      overSeatBodies.push({
        unitName: group.unitName,
        unitKind: group.unitKind,
        officeTitle: group.officeTitle,
        count: group.names.size,
        maxSeats,
      });
      overSeatSeen.add(`${normUnit}|town-board`);
    }
  }

  for (const [normUnit, board] of wiTownBoardMembers) {
    const maxSeats = seatLimits?.get(`${normUnit}|town board`) ?? 5;
    if (board.names.size > maxSeats && !overSeatSeen.has(`${normUnit}|town-board`)) {
      overSeatBodies.push({
        unitName: board.unitName,
        unitKind: 'town',
        officeTitle: 'Town Board',
        count: board.names.size,
        maxSeats,
      });
    }
  }

  for (const [normUnit, cityBoard] of mnCityBoardMembers) {
    const mayorLimit = seatLimits?.get(`${normUnit}|mayor`) ?? 1;
    if (cityBoard.mayors.size > mayorLimit) {
      overSeatBodies.push({
        unitName: cityBoard.unitName,
        unitKind: 'city',
        officeTitle: 'Mayor',
        count: cityBoard.mayors.size,
        maxSeats: mayorLimit,
      });
    }
    const maxCitySeats =
      seatLimits?.get(`${normUnit}|city council`) ?? seatLimits?.get(normUnit) ?? 5;
    if (cityBoard.names.size > maxCitySeats) {
      overSeatBodies.push({
        unitName: cityBoard.unitName,
        unitKind: 'city',
        officeTitle: 'City Council',
        count: cityBoard.names.size,
        maxSeats: maxCitySeats,
      });
    }
  }

  for (const [normUnit, twp] of ilTownshipHolders) {
    const maxHolders = seatLimits?.get(`${normUnit}|township`) ?? IL_TOWNSHIP_MAX_HOLDERS;
    if (twp.names.size > maxHolders) {
      overSeatBodies.push({
        unitName: twp.unitName,
        unitKind: 'township',
        officeTitle: 'Township Elected Officers',
        count: twp.names.size,
        maxSeats: maxHolders,
      });
    }
  }

  return { missingPlacesInText, overSeatBodies };
}

// --- County board supervisory district parser (`CDM-03`) ---

/** Minimum fraction of expected supervisory districts required to accept a county board parse. */
export const COUNTY_BOARD_MIN_COVERAGE = 0.8;

const COUNTY_BOARD_START_RE =
  /^(?:(?:[A-Za-z .'-]{1,40}\s+)?county\s+board(?:\s+of)?\s+supervisors?|county\s+supervisors?|county\s+board\s+members?|board\s+of\s+supervisors?(?:\s+by\s+district)?|supervisory\s+districts?)(?:\s*\([^)]*\))?$/iu;

const COUNTY_BOARD_STOP_RE =
  /^(?:county\s+(?:officers?|officials?|departments?|elected\s+officials?|constitutional\s+officers?|clerks?|staff|committees?)|elected\s+county\s+officers?|constitutional\s+officers?|standing\s+committees?|committees?|department\s+heads?|circuit\s+court|judicial|courts?|state\s+(?:officers?|officials?|senate|assembly|representatives?)|federal|u\.?s\.?\s+(?:senat|house|rep|congress)|congressional|legislative|town\s+officials?|village\s+officials?|city\s+officials?|municipal\s+officials?|municipalities|school\s+districts?)$/iu;

const COUNTY_BOARD_MUNICIPAL_TAIL_RE =
  /\s*(?:[-–—|•]|\b(?:town|village|city)\s+of\b|\bwards?\s+\d)/iu;

function extractBoardRole(raw: string): { readonly cleaned: string; readonly role: string | null } {
  let role: string | null = null;
  if (/\b(?:2nd|second)\s+vice\s+chair(?:person|man|woman)?\b/iu.test(raw)) {
    role = '2nd Vice Chair';
  } else if (/\b(?:1st|first)\s+vice\s+chair(?:person|man|woman)?\b/iu.test(raw)) {
    role = '1st Vice Chair';
  } else if (/\bvice[\s-]+chair(?:person|man|woman)?\b/iu.test(raw)) {
    role = 'Vice Chair';
  } else if (/\b(?:board\s+)?chair(?:person|man|woman)?\b/iu.test(raw)) {
    role = 'Chair';
  }
  const cleaned = words(
    raw
      .replace(
        /\(\s*(?:(?:1st|2nd|first|second)\s+)?(?:vice[\s-]+)?(?:board\s+)?chair(?:person|man|woman)?\s*\)/giu,
        ' ',
      )
      .replace(
        /(?:,\s*|\s+[-–—]\s+|\s+)(?:(?:1st|2nd|first|second)\s+)?(?:vice[\s-]+)?(?:board\s+)?chair(?:person|man|woman)?\b/giu,
        ' ',
      ),
  );
  return { cleaned, role };
}

function cleanCountySupervisorCandidate(raw: string): {
  readonly text: string;
  readonly role: string | null;
} {
  let trimmed = words(raw);
  const municipalCut = COUNTY_BOARD_MUNICIPAL_TAIL_RE.exec(trimmed);
  if (municipalCut !== null && municipalCut.index > 0) {
    trimmed = words(trimmed.slice(0, municipalCut.index));
  }
  const { cleaned, role } = extractBoardRole(trimmed);
  return { text: cleaned, role };
}

export type ParseCountyBoardOptions = {
  readonly entry: Pick<
    CountyLocalDirectoryEntry,
    'directory' | 'state' | 'county' | 'name_order' | 'skip_words' | 'last_election_date'
  >;
  readonly lines: readonly string[];
  readonly expectedDistricts: number;
  readonly termEnd: string | null;
  readonly editionDate: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly placeNames: ReadonlySet<string>;
  readonly diagnosticsMut?: { refusedPlaceNames: string[]; rejectedFirms: string[] };
};

export type CountyBoardParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly diagnostics: CountyBoardParseDiagnostics;
};

/**
 * Parses numbered county board supervisor district listings (e.g. `District 1: Jane Doe`,
 * `1. Jane Doe`, `Jane Doe - District 1`, or `District 1` followed by `Jane Doe`), enforcing
 * place-name refusal (`CDM-14`), strict `1..expectedDistricts` bounds, zero-PII contact
 * stripping, and the >= 80% district coverage guard (`CDM-03`).
 */
export function parseCountyBoardDistricts(
  options: ParseCountyBoardOptions,
): CountyBoardParseResult {
  const {
    entry,
    lines,
    expectedDistricts,
    termEnd: configuredTermEnd,
    editionDate,
    sourceUrl,
    readOn,
    placeNames,
  } = options;
  const diagMut = options.diagnosticsMut ?? {
    refusedPlaceNames: [] as string[],
    rejectedFirms: [] as string[],
  };

  if (!Number.isInteger(expectedDistricts) || expectedDistricts <= 0) {
    return {
      rows: [],
      diagnostics: { expectedDistricts, capturedDistricts: 0, coverage: 0, accepted: false },
    };
  }

  const byDistrict = new Map<number, DirectoryRow>();
  let inSection = false;
  let pendingDistrict: number | null = null;
  let awaitingSplitDistrictNum = false;

  const stripTrailingHomeAddress = (raw: string): string => {
    // Kewaunee and Clark print `Name, 123 Main St` or `Name, E4200 County Road C` or `Name user@example.gov`.
    const withoutEmail = raw.replace(/\s+\S+@\S+.*$/u, '');
    const withoutCommaAddr = withoutEmail.replace(
      /\s*,\s*(?:\d{1,6}\s+|[NSEW]\d{1,5}\s+|P\.?O\.?\s*Box|R\.?R\.?\s*\d|Route\s+\d).*$/iu,
      '',
    );
    return words(withoutCommaAddr);
  };

  const tryRecord = (districtNum: number, rawCandidate: string): boolean => {
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > expectedDistricts) {
      return false;
    }
    if (byDistrict.has(districtNum)) return true;

    const { text: withoutRole, role } = cleanCountySupervisorCandidate(
      stripTrailingHomeAddress(rawCandidate),
    );
    const fields = extractHolderLineFields(withoutRole, {
      state: entry.state,
      unitKind: 'county',
      nameOrder: entry.name_order,
    });
    if (fields.selection === 'appointed') return false;

    const effectiveTermEnd = fields.termEnd ?? configuredTermEnd;
    if (
      effectiveTermEnd !== null &&
      !isTermCurrentForElection(effectiveTermEnd, entry.last_election_date, readOn)
    ) {
      return false;
    }

    const holder = parseGuardedHolder(fields.nameText, placeNames, diagMut);
    if (holder === null) return false;

    const seat = `District ${String(districtNum)}`;
    const quoteParts = [
      `${entry.county} County Board of Supervisors`,
      seat,
      role,
      holder.full,
      fields.party,
      effectiveTermEnd ? `term ends ${effectiveTermEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    byDistrict.set(
      districtNum,
      directoryRow({
        directory: entry.directory,
        unit: {
          state: entry.state,
          name: `${entry.county} County`,
          kind: 'county',
          county: entry.county,
        },
        officeTitle: 'County Board Supervisor',
        bodyName: 'Board of Supervisors',
        seat,
        holder,
        role,
        party: fields.party,
        termEnd: effectiveTermEnd,
        selection: 'elected',
        sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn,
        asOf: editionDate,
      }),
    );
    return true;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    if (COUNTY_BOARD_START_RE.test(line.replace(/[:\-–—•*]+$/u, '').trim())) {
      inSection = true;
      pendingDistrict = null;
      continue;
    }

    if (!inSection) continue;

    // Exit section when a new major non-board section or municipal unit heading starts.
    if (COUNTY_BOARD_STOP_RE.test(line.replace(/[:\-–—•*]+$/u, '').trim())) {
      inSection = false;
      pendingDistrict = null;
      continue;
    }
    const unitCheck = classifyUnitHeading(line, entry.skip_words);
    if (unitCheck !== null) {
      inSection = false;
      pendingDistrict = null;
      continue;
    }

    // Skip pure contact/mailing lines.
    if (
      /^(?:\d{3,5}\s+[A-Za-z]|p\.?o\.?\s*box|\(\d{3}\)|\d{3}[-.]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|fax|email|tel|address|meets|meeting|term\s+expires)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // 0. Two-line split Kewaunee heading (`District No .` followed by `1,` on next line).
    if (/^(?:supervisory\s+)?(?:district|dist\.?)\s*no\s*\.?$/iu.test(line)) {
      awaitingSplitDistrictNum = true;
      pendingDistrict = null;
      continue;
    }
    if (awaitingSplitDistrictNum) {
      const splitNum = /^(\d{1,3})\s*(?:[,:\-–—]|\([^)]*\))*\s*(.*)$/u.exec(line);
      awaitingSplitDistrictNum = false;
      if (splitNum?.[1] !== undefined) {
        const n = Number(splitNum[1]);
        const rest = words(splitNum[2] ?? '');
        if (rest !== '' && !/^(?:wards?|town|village|city)\b/iu.test(rest)) {
          tryRecord(n, rest);
        } else {
          pendingDistrict = n >= 1 && n <= expectedDistricts ? n : null;
        }
        continue;
      }
    }

    // 1. Standalone district heading (`District 1`, `Supervisory District #4`, `Dist. 12`,
    //    Clark `District No. 1 (Town of X, Ward 1)`, Kewaunee `District No . 1,`)
    const standaloneDist =
      /^(?:supervisory\s+)?(?:district|dist\.?)\s*(?:no\s*\.?\s*|#)?(\d{1,3})\s*(?:\([^)]*\))?\s*[,:\-–—]?$/iu.exec(
        line,
      );
    if (standaloneDist?.[1] !== undefined) {
      const n = Number(standaloneDist[1]);
      pendingDistrict = n >= 1 && n <= expectedDistricts ? n : null;
      continue;
    }

    // 2. Explicit `District N <sep> Name` (including `District No . N, Name` and `District No. N (wards) Name`)
    const distFirst =
      /^(?:supervisory\s+)?(?:district|dist\.?)\s*(?:no\s*\.?\s*|#)?(\d{1,3})(?:\s*\([^)]*\))?(?:\s*[,:\-–—|.]\s*|\s+)(.+)$/iu.exec(
        line,
      );
    if (distFirst?.[1] !== undefined && distFirst[2] !== undefined) {
      const rest = words(distFirst[2]);
      if (/^(?:wards?\b|town\s+of\b|village\s+of\b|city\s+of\b)/iu.test(rest)) {
        const n = Number(distFirst[1]);
        pendingDistrict = n >= 1 && n <= expectedDistricts ? n : null;
        continue;
      }
      pendingDistrict = null;
      tryRecord(Number(distFirst[1]), rest);
      continue;
    }

    // 3. Name first followed by `District N` (`Jane Doe - District 1`, `Jane Doe (District 1)`, `Jane Doe | Dist. 1`, `Jane Doe, District 1`)
    const nameFirst =
      /^(.+?)(?:\s*[-–—|,]\s*|\s*\(\s*)(?:supervisory\s+)?(?:district|dist\.?)\s*(?:no\.?\s*|#)?(\d{1,3})\s*\)?(?:\s+.*)?$/iu.exec(
        line,
      );
    if (nameFirst?.[1] !== undefined && nameFirst[2] !== undefined) {
      pendingDistrict = null;
      tryRecord(Number(nameFirst[2]), nameFirst[1]);
      continue;
    }

    // 4. Bare numbered district line inside County Board section (`1. Jane Doe`, `1 | Jane Doe`, `1 - Jane Doe`, `1 Jane Doe`)
    const numbered = /^(\d{1,2})(?:\s*[.)\-–—|:]\s*|\s+)([A-Z][A-Za-z.'’"-]+(?:\s+.+))$/u.exec(
      line,
    );
    if (numbered?.[1] !== undefined && numbered[2] !== undefined) {
      const n = Number(numbered[1]);
      if (n >= 1 && n <= expectedDistricts) {
        pendingDistrict = null;
        tryRecord(n, numbered[2]);
        continue;
      }
    }

    // 5. Name line immediately following a standalone `District N` heading.
    if (pendingDistrict !== null) {
      const d = pendingDistrict;
      pendingDistrict = null;
      tryRecord(d, line);
    }
  }

  const capturedDistricts = byDistrict.size;
  const coverage = capturedDistricts / expectedDistricts;
  // Exact >= 80% district coverage guard (integer math: captured * 5 >= expected * 4).
  const accepted = capturedDistricts * 5 >= expectedDistricts * 4;
  const rows = accepted
    ? [...byDistrict.entries()].sort((a, b) => a[0] - b[0]).map(([, row]) => row)
    : [];

  return {
    rows,
    diagnostics: {
      expectedDistricts,
      capturedDistricts,
      coverage,
      accepted,
    },
  };
}

/** Wisconsin school board members elected April 6, 2027 take office on April 26, 2027. */
export const WI_SCHOOL_BOARD_TURNOVER_HOLD_ON = '2027-04-26';

const WAUKESHA_SCHOOL_NON_MEMBER_RE =
  /\b(?:board\s+secretary|secretary\s+to\s+the\s+board|recording\s+secretary|executive\s+assistant|administrative\s+assistant|district\s+administrator|superintendent|business\s+manager)\b/iu;

const WAUKESHA_SCHOOL_CONTACT_RE =
  /^(?:\d{1,6}\s+[A-Za-z]|[NSEW]\d{1,5}\s|p\.?o\.?\s*box|\(?\d{3}\)?[\s.-]\d{3}|\S+@\S+|https?:\/\/|www\.|phone|fax|email)/iu;

/**
 * Parses the school district section of the Waukesha County directory PDF:
 * - Reads district headings ending in `School District` (or `School District of ...`)
 * - Parses `School Board Member (seat)` / `School Board President` lines, including wrapped roles
 * - Strictly excludes non-member board secretaries and district administrators
 * - Enforces Wisconsin's April 26, 2027 school turnover hold on pre-election editions
 * - Strips all home addresses, phones, and emails at parse time
 */
export function parseWaukeshaSchoolSection(options: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly lines: readonly string[];
  readonly editionDate: string | null;
  readonly sourceUrl: string;
  readonly readOn: string;
}): readonly DirectoryRow[] {
  const { entry, lines, editionDate, sourceUrl, readOn } = options;

  if (
    readOn >= WI_SCHOOL_BOARD_TURNOVER_HOLD_ON &&
    (editionDate === null || editionDate < WI_SCHOOL_BOARD_TURNOVER_HOLD_ON)
  ) {
    return [];
  }

  const rows: DirectoryRow[] = [];
  let currentDistrict: string | null = null;
  let pendingSeat: string | null = null;
  let pendingRole: string | null = null;
  let expectingSchoolMember = false;
  const seenByDistrict = new Map<string, Set<string>>();

  const normalizeDistrict = (raw: string): string =>
    words(
      raw
        .replace(/^school\s+district\s+of\s+(.+)$/iu, '$1 School District')
        .replace(/[,:;]+$/u, ''),
    );

  const extractSeatFromLine = (raw: string): string | null => {
    const paren = /\(([^()]{2,60})\)/u.exec(raw);
    if (!paren?.[1]) return null;
    const inner = words(paren[1]);
    if (
      /^(?:appointed|secretary|president|vice\s+president|clerk|treasurer|member)$/iu.test(inner)
    ) {
      return null;
    }
    return inner;
  };

  const extractRoleFromLine = (raw: string): string | null => {
    if (/\bvice[\s-]*president\b/iu.test(raw)) return 'Vice President';
    if (/\bpresident\b/iu.test(raw)) return 'President';
    if (/\bclerk\b/iu.test(raw)) return 'Clerk';
    if (/\btreasurer\b/iu.test(raw)) return 'Treasurer';
    return null;
  };

  const recordMember = (rawName: string, seat: string | null, role: string | null) => {
    if (currentDistrict === null) return;
    if (WAUKESHA_SCHOOL_NON_MEMBER_RE.test(rawName)) return;
    const cleaned = words(
      rawName.split(
        /\s+\d{1,6}\s+[A-Za-z]|\s+[NSEW]\d{1,5}\s|\s+Hwy\.?\s|\s+P\.?O\.?\s+Box|\s+\(?\d{3}\)?[\s.-]\d{3}|\s+\S+@\S+/iu,
      )[0] ?? '',
    )
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/[,:;/-]+$/u, '')
      .trim();
    if (
      cleaned === '' ||
      WAUKESHA_SCHOOL_CONTACT_RE.test(cleaned) ||
      /\d/u.test(cleaned) ||
      /^(?:vacant|vacancy|open|tbd|none|n\/a)$/iu.test(cleaned)
    ) {
      return;
    }
    const holder = cleanHolderWithNameFallback(cleaned);
    if (holder === null || holder.first === null || holder.last === null || holder.last.length < 2)
      return;

    const districtSeen = seenByDistrict.get(currentDistrict) ?? new Set<string>();
    const key = holder.full.toLowerCase();
    if (districtSeen.has(key) || districtSeen.size >= 9) return;

    const row = directoryRow({
      directory: entry.directory,
      unit: {
        state: entry.state,
        name: currentDistrict,
        kind: 'school_district',
        county: entry.county,
      },
      officeTitle: 'Board Member',
      bodyName: 'School Board',
      seat,
      role,
      holder,
      selection: 'elected',
      asOf: editionDate,
      sourceUrl,
      quote: words(
        `Waukesha County Directory | ${currentDistrict} | School Board${seat ? ` (${seat})` : ''}${role ? ` | ${role}` : ''} | ${holder.full}`,
      ),
      readOn,
    });
    if (rowCarriesContact(row)) return;
    districtSeen.add(key);
    seenByDistrict.set(currentDistrict, districtSeen);
    rows.push(row);
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    // Exit a school district if a municipal heading appears.
    if (/^(?:city|village|town)\s+of\s+/iu.test(line)) {
      currentDistrict = null;
      expectingSchoolMember = false;
      pendingSeat = null;
      pendingRole = null;
      continue;
    }

    if (
      /\bschool\s+district\b/iu.test(line) &&
      !/^school\s+board\b/iu.test(line) &&
      !WAUKESHA_SCHOOL_CONTACT_RE.test(line) &&
      line.length <= 90
    ) {
      currentDistrict = normalizeDistrict(line);
      expectingSchoolMember = false;
      pendingSeat = null;
      pendingRole = null;
      continue;
    }

    if (currentDistrict === null) continue;
    if (WAUKESHA_SCHOOL_CONTACT_RE.test(line)) continue;

    // Strictly skip non-member board secretary and administration lines.
    if (WAUKESHA_SCHOOL_NON_MEMBER_RE.test(line)) {
      expectingSchoolMember = false;
      pendingSeat = null;
      pendingRole = null;
      continue;
    }

    if (/^school\s+board\b/iu.test(line)) {
      const seat = extractSeatFromLine(line);
      const role = extractRoleFromLine(line);

      // Check inline `School Board Member (seat): Name` or `School Board President - Name`.
      // When the text after a dash is a role, seat, or municipal area (e.g. `School Board - Town of Lisbon`
      // or `School Board - Vice President`), treat it as the header for the person on the next line.
      const inline =
        /^school\s+board(?:\s+(?:member|president|vice[\s-]*president|clerk|treasurer))?(?:\s*\([^)]*\))?\s*[:\-–—]\s*(.+)$/iu.exec(
          line,
        );
      if (inline?.[1]) {
        const rhs = words(inline[1]);
        if (WAUKESHA_SCHOOL_NON_MEMBER_RE.test(rhs)) {
          expectingSchoolMember = false;
          continue;
        }
        const rhsIsRoleOrSeat =
          /\b(?:president|vice[\s-]*president|clerk|treasurer|member|seat|area|district|zone|ward|at[\s-]*large|town|village|city|north|south|east|west|unexpired|term)\b/iu.test(
            rhs,
          );
        if (rhsIsRoleOrSeat) {
          expectingSchoolMember = true;
          pendingRole = extractRoleFromLine(rhs) ?? role;
          pendingSeat =
            seat ??
            (!/^(?:president|vice[\s-]*president|clerk|treasurer|member)$/iu.test(rhs)
              ? rhs
              : null);
          continue;
        }
        recordMember(rhs, seat, role);
        expectingSchoolMember = false;
        pendingSeat = null;
        pendingRole = null;
        continue;
      }

      // Check `School Board Member (seat) Name` without separator if trailing tokens look like a name.
      const afterTitle = words(
        line
          .replace(
            /^school\s+board(?:\s+(?:member|president|vice[\s-]*president|clerk|treasurer))?(?:\s*\([^)]*\))?/iu,
            '',
          )
          .trim(),
      );
      if (
        afterTitle !== '' &&
        !/^(?:member|seat|area|district|north|south|east|west|at[\s-]*large|\()$/iu.test(afterTitle)
      ) {
        recordMember(afterTitle, seat, role);
        expectingSchoolMember = false;
        pendingSeat = null;
        pendingRole = null;
        continue;
      }

      // Wrapped role/seat header: name follows on the next non-contact line (or wrapped seat line first).
      expectingSchoolMember = true;
      pendingSeat = seat;
      pendingRole = role;
      continue;
    }

    if (expectingSchoolMember) {
      // Handle wrapped seat line like `(Area 2)` or `Vice President` before the name.
      if (/^\([^()]{2,60}\)$/u.test(line)) {
        pendingSeat = extractSeatFromLine(line) ?? pendingSeat;
        continue;
      }
      if (/^(?:member|president|vice[\s-]*president|clerk|treasurer)$/iu.test(line)) {
        pendingRole = extractRoleFromLine(line) ?? pendingRole;
        continue;
      }
      recordMember(line, pendingSeat, pendingRole);
      expectingSchoolMember = false;
      pendingSeat = null;
      pendingRole = null;
    }
  }

  return rows;
}

// --- Core table-driven parser (all shapes) ---

export type ParseCountyDirectoryOptions = {
  readonly entry: CountyLocalDirectoryEntry;
  readonly lines: readonly string[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly units?: readonly CountyScopedJurisdiction[] | undefined;
  readonly extraPlaceNames?: readonly string[] | undefined;
  readonly expectedPlaces?: readonly ExpectedCensusPlace[] | undefined;
  readonly seatLimits?: ReadonlyMap<string, number> | undefined;
  /** Embedded file date (PDF metadata or HTML modified date) when no printed edition date exists. */
  readonly embeddedDocumentDate?: string | null | undefined;
  /** Last known modification date of an undated page, used to reject pages predating an election. */
  readonly lastPageChangeDate?: string | null | undefined;
  /**
   * When true (default), drop only the units flagged by `overSeatBodies` instead of failing the
   * whole county directory. Set explicitly to `false` to fail closed on any over-seat body.
   */
  readonly dropOverSeatBodiesOnly?: boolean | undefined;
  /**
   * When true, fail the entire list if any expected Census place in text yielded zero rows.
   * Defaults to `false` so missing places are logged as alarms without emptying valid places.
   */
  readonly failOnMissingPlaces?: boolean | undefined;
  /**
   * When true (or for directories in `OLD_EDITION_PARTIAL_READ_DIRECTORIES`), read editions older
   * than `last_election_date` and emit ONLY seats proven not voted since `editionDate`.
   */
  readonly allowPartialOldEdition?: boolean | undefined;
};

const MUNICIPAL_TURNOVER_KINDS: ReadonlySet<DirectoryUnitKind> = new Set([
  'town',
  'village',
  'city',
  'township',
  'borough',
  'municipality',
]);

function resolveEditionDate(configured: string | null, extracted: string | null): string | null {
  if (configured === null) return extracted;
  if (extracted === null) return configured;
  const confIso = normalizeTermEndIso(configured) ?? configured;
  const extIso = normalizeTermEndIso(extracted) ?? extracted;
  return extIso > confIso ? extracted : configured;
}

const ALWAYS_SINGLE_SEAT_TITLES: ReadonlySet<string> = new Set([
  'mayor',
  'village president',
  'clerk',
  'treasurer',
  'clerk-treasurer',
  'town board chair',
  'highway superintendent',
  'highway commissioner',
  'tax collector',
  'coroner',
  'sheriff',
  'district attorney',
  'assessor',
]);

function isSingleSeatCountyDirectoryOffice(
  officeTitle: string,
  unitKind: DirectoryUnitKind | null,
  state: string,
): boolean {
  const lower = officeTitle.toLowerCase();
  if (ALWAYS_SINGLE_SEAT_TITLES.has(lower)) return true;
  if (
    lower === 'supervisor' &&
    (unitKind === 'town' || unitKind === 'township') &&
    (state === 'NY' || state === 'MI' || state === 'IL')
  ) {
    return true;
  }
  return false;
}

function dropConflictingSingleSeatRows(
  rows: readonly DirectoryRow[],
  state: string,
): readonly DirectoryRow[] {
  const peopleByOffice = new Map<string, Set<string>>();
  for (const row of rows) {
    if (row.holder === null || row.officeTitle === null) continue;
    if (!isSingleSeatCountyDirectoryOffice(row.officeTitle, row.unit.kind, state)) continue;
    const key = `${normalizePlaceKey(row.unit.name)}|${row.unit.kind ?? ''}|${row.officeTitle.toLowerCase()}`;
    const base = nameKey(row.holder.first, row.holder.last) ?? row.holder.full.toLowerCase();
    const personKey = row.holder.suffix ? `${base}|${row.holder.suffix}` : base;
    const set = peopleByOffice.get(key) ?? new Set<string>();
    set.add(personKey);
    peopleByOffice.set(key, set);
  }
  const conflicted = new Set<string>();
  for (const [key, people] of peopleByOffice) {
    if (people.size >= 2) conflicted.add(key);
  }
  if (conflicted.size === 0) return rows;
  return rows.filter((row) => {
    if (row.holder === null || row.officeTitle === null) return true;
    const key = `${normalizePlaceKey(row.unit.name)}|${row.unit.kind ?? ''}|${row.officeTitle.toLowerCase()}`;
    return !conflicted.has(key);
  });
}

/** All 28 organized townships of Hubbard County, Minnesota. */
const HUBBARD_COUNTY_TOWNSHIPS: ReadonlySet<string> = new Set([
  'AKELEY',
  'ARAGO',
  'BADOURA',
  'CLAY',
  'CLOVER',
  'CROW WING LAKE',
  'FARDEN',
  'FERN',
  'GUTHRIE',
  'HART LAKE',
  'HELGA',
  'HENDRICKSON',
  'HENRIETTA',
  'HUBBARD',
  'LAKE ALICE',
  'LAKE EMMA',
  'LAKE GEORGE',
  'LAKE HATTIE',
  'LAKEPORT',
  'MANTRAP',
  'NEVIS',
  'ROCKWOOD',
  'SCHOOLCRAFT',
  'STEGO',
  'STRAIGHT RIVER',
  'THORPE',
  'TODD',
  'WHITE OAK',
]);

const HUBBARD_GRID_TITLE_RE = /\bTownship\s+(Clerk|Treasurer|Assessor|Supervisor|Deputy\s+\w+)\b/gu;

const HUBBARD_ROLE_CAPS: Readonly<Record<string, number>> = {
  Supervisor: 3,
  Clerk: 1,
  Treasurer: 1,
};

function titleCaseHubbardTownship(upperName: string): string {
  return upperName.toLowerCase().replace(/\b([a-z])/gu, (_, c: string) => c.toUpperCase());
}

/**
 * Parses the Hubbard County, Minnesota township officer grid PDF (`As of June 26, 2026`).
 *
 * Each township section prints up to 3 officer names on a line above a line of matching
 * `Township Supervisor` / `Township Clerk` / `Township Treasurer` titles, with home addresses
 * and phone numbers standing beneath. Enforces:
 * - `HUBBARD COUNTY` page headers are never misread as Hubbard Township.
 * - Lines ending in `CITY` (such as `AKELEY CITY`) immediately end the current township.
 * - Any name or title marked `appointed` (or `Township Assessor` / `Deputy`) is excluded.
 * - All home addresses and phone numbers under each name are never read or stored.
 * - No township may exceed its elected seat count (`Supervisor <= 3`, `Clerk <= 1`, `Treasurer <= 1`).
 */
export function parseHubbardTownshipGrid(
  options: ParseCountyDirectoryOptions,
): CountyDirectoryParseResult {
  const { entry, lines, sourceUrl, readOn, units, seatLimits } = options;
  const rawText = lines.join('\n');
  const editionDate = resolveEditionDate(entry.edition_date, extractEditionDateFromText(rawText));

  const unitNames: readonly { readonly upper: string; readonly display: string }[] =
    units !== undefined && units.length > 0
      ? units
          .filter(
            (u) =>
              u.kind === 'township' &&
              (u.parent_key ?? `county:${entry.county_geoid}`) === `county:${entry.county_geoid}`,
          )
          .map((u) => {
            const bare = words(u.name.replace(/\s+(?:township|town)$/iu, ''));
            return { upper: bare.toUpperCase(), display: bare };
          })
          .sort((a, b) => b.upper.length - a.upper.length)
      : [...HUBBARD_COUNTY_TOWNSHIPS]
          .map((upper) => ({ upper, display: titleCaseHubbardTownship(upper) }))
          .sort((a, b) => b.upper.length - a.upper.length);

  type RawHubbardEntry = {
    readonly township: string;
    readonly officeTitle: 'Supervisor' | 'Clerk' | 'Treasurer';
    readonly holder: NonNullable<ReturnType<typeof holderName>>;
  };

  const collected: RawHubbardEntry[] = [];
  const unreadLines: string[] = [];
  let currentTownship: { readonly upper: string; readonly display: string } | null = null;
  let prev = '';
  let prevWasTitle = false;

  for (const rawLine of lines) {
    const line = rawLine.replace(/ \| /gu, ' ').replace(/\s+/gu, ' ').trim();
    if (line === '') continue;

    // Page header `HUBBARD COUNTY` (or any `* COUNTY` line) is NOT Hubbard Township.
    if (/\bCOUNTY\b$/iu.test(line) || /^HUBBARD\s+COUNTY\b/iu.test(line)) {
      continue;
    }

    // Check for an all-caps municipal/township heading at the start of the line.
    const capsMatch = /^([A-Z]{3,}(?: [A-Z]{3,})*)(?= |$)/u.exec(line);
    if (capsMatch?.[1] !== undefined && !/^(?:HUBBARD COUNTY|JFMA)\b/u.test(line)) {
      const caps = capsMatch[1];
      if (/\bCITY$/u.test(caps)) {
        // `AKELEY CITY`, `NEVIS CITY`, etc. immediately end the active township section.
        currentTownship = null;
        prev = line;
        prevWasTitle = false;
        continue;
      }
      const exact = unitNames.filter((u) => u.upper === caps);
      const matched =
        exact.length > 0 ? exact : unitNames.filter((u) => u.upper.startsWith(`${caps} `));
      if (matched.length === 1 && matched[0] !== undefined) {
        currentTownship = matched[0];
      } else if (/^(.+?)\s+TOWNSHIP$/iu.test(caps)) {
        const bare = caps.replace(/\s+TOWNSHIP$/iu, '').trim();
        const byBare = unitNames.find((u) => u.upper === bare);
        currentTownship = byBare ?? { upper: bare, display: titleCaseHubbardTownship(bare) };
      }
    } else if (/^(?:City\s+of\s+|[A-Za-z][A-Za-z .'-]+\s+City$)/iu.test(line)) {
      currentTownship = null;
      prev = line;
      prevWasTitle = false;
      continue;
    }

    const titleMatches = [...line.matchAll(HUBBARD_GRID_TITLE_RE)];
    const isTitleRow = titleMatches.length > 0;

    if (isTitleRow && currentTownship !== null && !prevWasTitle) {
      let nameLine = prev;
      if (nameLine.startsWith(`${currentTownship.upper} `)) {
        nameLine = nameLine.slice(currentTownship.upper.length + 1);
      }

      // Mark any `(appointed)` tag attached to a name BEFORE stripping parentheticals so an
      // appointed assessor or deputy never slips through.
      const markedLine = nameLine
        .replace(/\([^)]*\bappointed\b[^)]*\)/giu, ' __APPOINTED__ ')
        .replace(/\bappointed\b/giu, ' __APPOINTED__ ')
        .replace(/\([^)]*\)/gu, ' ')
        .replace(/\b(?:20\d\d-?|\d\d-\d\d)(?= |$)/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim();

      // Tokenize names while preserving Jr/Sr/II/III suffixes, initials, and __APPOINTED__ markers.
      const rawTokens = markedLine.split(' ').filter(Boolean);
      const appointedTokenIndices = new Set<number>();
      const cleanTokens: string[] = [];
      for (const tok of rawTokens) {
        if (tok === '__APPOINTED__') {
          if (cleanTokens.length > 0) appointedTokenIndices.add(cleanTokens.length - 1);
          continue;
        }
        cleanTokens.push(tok);
      }

      const suffixMerged: { readonly token: string; readonly appointed: boolean }[] = [];
      for (let i = cleanTokens.length - 1; i >= 0; i -= 1) {
        const tok = cleanTokens[i] ?? '';
        if (/^(?:Jr|Sr|II|III)\.?,?$/u.test(tok)) {
          suffixMerged.unshift({ token: `~${tok}`, appointed: appointedTokenIndices.has(i) });
          continue;
        }
        suffixMerged.unshift({ token: tok, appointed: appointedTokenIndices.has(i) });
      }

      const wordItems: { text: string; appointed: boolean }[] = [];
      let pendingInitial = '';
      let pendingInitialAppointed = false;
      for (const item of suffixMerged) {
        if (item.token.startsWith('~')) {
          const last = wordItems[wordItems.length - 1];
          if (last !== undefined) {
            last.text = `${last.text} ${item.token.slice(1)}`;
            if (item.appointed) last.appointed = true;
          }
          continue;
        }
        if (/^(?:[A-Z]\.?|[A-Z]{2})$/u.test(item.token) && wordItems.length > 0) {
          pendingInitial = item.token;
          pendingInitialAppointed = item.appointed;
          continue;
        }
        wordItems.push({
          text: pendingInitial !== '' ? `${pendingInitial} ${item.token}` : item.token,
          appointed: item.appointed || pendingInitialAppointed,
        });
        pendingInitial = '';
        pendingInitialAppointed = false;
      }

      // Check title row segments for inline `(appointed)` markers alongside each title.
      const titleSlots = titleMatches.map((m, idx) => {
        const start = m.index;
        const end =
          idx + 1 < titleMatches.length
            ? (titleMatches[idx + 1]?.index ?? line.length)
            : line.length;
        const segment = line.slice(start, end);
        return {
          rawRole: m[1] ?? '',
          appointedInTitle: /\bappointed\b/iu.test(segment),
        };
      });

      const need = titleSlots.length * 2;
      const good = wordItems.slice(-need);
      const left = wordItems.slice(0, -need);
      const wordOk = (text: string): boolean =>
        /^(?:[A-Z]{1,2}\.? )?\p{Lu}[\p{L}'’.-]+(?: (?:Jr|Sr|II|III)\.?)?$/u.test(text);

      const looksAligned =
        good.length === need &&
        good.every((item) => wordOk(item.text)) &&
        !(
          left.length > 0 &&
          /^\p{Lu}[\p{L}'’-]+$/u.test(left[left.length - 1]?.text ?? '') &&
          nameLine === prev &&
          titleSlots.length < 3
        );

      if (looksAligned) {
        for (let i = 0; i < titleSlots.length; i += 1) {
          const slot = titleSlots[i];
          const firstWord = good[2 * i];
          const lastWord = good[2 * i + 1];
          if (slot === undefined || firstWord === undefined || lastWord === undefined) continue;
          if (slot.appointedInTitle || firstWord.appointed || lastWord.appointed) continue;

          const officeTitle: 'Supervisor' | 'Clerk' | 'Treasurer' | null = /^Clerk/u.test(
            slot.rawRole,
          )
            ? 'Clerk'
            : /^Treas/u.test(slot.rawRole)
              ? 'Treasurer'
              : /^Superv/u.test(slot.rawRole)
                ? 'Supervisor'
                : null;
          if (officeTitle === null) continue;

          const rawFull = words(`${firstWord.text} ${lastWord.text}`);
          const holder = holderName(rawFull);
          if (holder === null || holder.first === null || holder.last === null) continue;

          collected.push({
            township: currentTownship.display,
            officeTitle,
            holder,
          });
        }
      } else {
        unreadLines.push(`${currentTownship.display}: unclear grid row`);
      }
    }

    prev = line;
    prevWasTitle = isTitleRow;
  }

  // Deduplicate per (township, officeTitle, person) and enforce per-township seat limits.
  const byTownshipRole = new Map<string, RawHubbardEntry[]>();
  const seenPerson = new Set<string>();
  for (const item of collected) {
    const personKey = `${item.township.toLowerCase()}|${item.officeTitle}|${item.holder.full.toLowerCase()}`;
    if (seenPerson.has(personKey)) continue;
    seenPerson.add(personKey);
    const groupKey = `${item.township}|${item.officeTitle}`;
    const list = byTownshipRole.get(groupKey) ?? [];
    list.push(item);
    byTownshipRole.set(groupKey, list);
  }

  const rows: DirectoryRow[] = [];
  const overSeatBodies: OverSeatAlarm[] = [];

  for (const [groupKey, items] of byTownshipRole) {
    const [township, officeTitle] = groupKey.split('|') as [
      string,
      'Supervisor' | 'Clerk' | 'Treasurer',
    ];
    const bodyKey = `township|${normalizePlaceKey(township)}|${officeTitle.toLowerCase()}`;
    const cap = seatLimits?.get(bodyKey) ?? HUBBARD_ROLE_CAPS[officeTitle] ?? 1;
    if (items.length > cap) {
      overSeatBodies.push({
        unitName: township,
        unitKind: 'township',
        officeTitle,
        count: items.length,
        maxSeats: cap,
      });
      unreadLines.push(
        `Hubbard ${township} ${officeTitle}: held over-seat township (${String(items.length)} > ${String(cap)})`,
      );
      continue;
    }

    const bodyName =
      officeTitle === 'Supervisor'
        ? 'Town Board of Supervisors'
        : officeTitle === 'Clerk'
          ? 'Office of the Town Clerk'
          : 'Office of the Town Treasurer';

    for (const item of items) {
      rows.push(
        directoryRow({
          directory: entry.directory,
          unit: {
            state: 'MN',
            name: item.township,
            kind: 'township',
            county: entry.county,
          },
          officeTitle: item.officeTitle,
          bodyName,
          holder: item.holder,
          selection: 'elected',
          sourceUrl,
          quote: words(`${item.township} Township | ${item.officeTitle} | ${item.holder.full}`),
          readOn,
          asOf: editionDate,
        }),
      );
    }
  }

  const cleaned = cleanRows(rows);
  return {
    rows: cleaned.rows,
    unreadLines,
    diagnostics: {
      editionDate,
      refusedPreElectionEdition: false,
      heldFutureEdition: false,
      turnoverHoldActive: false,
      heldTurnoverRows: 0,
      expiredTermRows: 0,
      refusedPlaceNames: [],
      rejectedFirms: [],
      missingPlacesInText: [],
      overSeatBodies,
      countyBoard: null,
      guardFailed: false,
    },
  };
}

/**
 * Parses lines extracted from a county local directory according to its table profile (`entry`),
 * applying all shared guards (pre-election edition refusal, April 20 turnover hold, `MM/YYYY` & CA
 * statutory term-end expiration, place-name refusal, immediate board closing, hired-firm rejection,
 * missing-place alarm, over-seat board alarm, and county board >=80% district coverage guard).
 */
const ROSEAU_COUNTY_TOWNSHIPS: readonly string[] = [
  'Barnett',
  'Barto',
  'Beaver',
  'Cedarbend',
  'Deer',
  'Dewey',
  'Dieter',
  'Enstrom',
  'Falun',
  'Golden Valley',
  'Grimstad',
  'Hereim',
  'Huss',
  'Jadis',
  'Lake',
  'Laona',
  'Lind',
  'Malung',
  'Mickinock',
  'Moose',
  'Moranville',
  'Nereson',
  'Palmville',
  'Pohlitz',
  'Polonia',
  'Poplar Grove',
  'Reine',
  'Ross',
  'Skagen',
  'Soler',
  'Spruce',
  'Stafford',
  'Stokes',
];

/**
 * Parses Roseau County's 5-column horizontal township officers PDF by routing directly through
 * `parseCensusAnchoredBlockDirectory` with county-scoped township units and enforcing per-column
 * term expiration and the March 2027 Minnesota township turnover hold.
 */
function parseRoseauTownshipDirectory(
  options: ParseCountyDirectoryOptions,
  editionDate: string | null,
  isUndated: boolean,
): CountyDirectoryParseResult {
  const { entry, lines, sourceUrl, readOn, units } = options;
  const turnoverHoldOn = entry.turnover_hold_on ?? null;
  const turnoverHoldActive =
    turnoverHoldOn !== null &&
    readOn >= turnoverHoldOn &&
    (editionDate === null || editionDate < turnoverHoldOn);

  const countyUnits: BlockExpectedUnit[] =
    units !== undefined && units.length > 0
      ? units
          .filter(
            (u) =>
              u.state === entry.state &&
              u.census_active &&
              unitBelongsToCounty(u, entry.county_geoid),
          )
          .map((u) => {
            const mapped = mapJurisdictionKind(u.kind);
            if (mapped === null) return null;
            return { source_key: u.source_key, name: u.name, kind: mapped };
          })
          .filter((u): u is BlockExpectedUnit => u !== null)
      : ROSEAU_COUNTY_TOWNSHIPS.map((name, idx) => ({
          source_key: `township:MN:${entry.county_geoid}:${String(idx + 1)}`,
          name: `${name} Township`,
          kind: 'township' as const,
        }));

  const placeNames = new Set<string>([
    entry.county.toLowerCase(),
    ...countyUnits.map((u) => u.name.replace(/\s+township$/iu, '').toLowerCase()),
  ]);

  const blockParsed = parseCensusAnchoredBlockDirectory({
    entry,
    lines,
    countyUnits,
    placeNames,
    sourceUrl,
    readOn,
    editionDate,
    undated: isUndated,
  });

  if (turnoverHoldActive) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        refusedPreElectionEdition: false,
        heldFutureEdition: false,
        turnoverHoldActive: true,
        heldTurnoverRows: blockParsed.rows.length,
        expiredTermRows: blockParsed.expiredTermRows,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        countyBoard: null,
        guardFailed: false,
      },
    };
  }

  return {
    rows: blockParsed.rows,
    unreadLines: [],
    diagnostics: {
      editionDate,
      refusedPreElectionEdition: false,
      heldFutureEdition: false,
      turnoverHoldActive: false,
      heldTurnoverRows: 0,
      expiredTermRows: blockParsed.expiredTermRows,
      refusedPlaceNames: [],
      rejectedFirms: [],
      missingPlacesInText: [],
      overSeatBodies: [],
      countyBoard: null,
      guardFailed: false,
    },
  };
}

const KITTSON_TOWNSHIP_NAMES: ReadonlyMap<string, string> = new Map([
  ['arveson', 'Arveson'],
  ['cannon', 'Cannon'],
  ['caribou', 'Caribou'],
  ['clow', 'Clow'],
  ['davis', 'Davis'],
  ['deerwood', 'Deerwood'],
  ['granville', 'Granville'],
  ['hallock', 'Hallock'],
  ['hampden', 'Hampden'],
  ['hazelton', 'Hazelton'],
  ['hill', 'Hill'],
  ['jupiter', 'Jupiter'],
  ['norway', 'Norway'],
  ['pelan', 'Pelan'],
  ['percy', 'Percy'],
  ['poppleton', 'Poppleton'],
  ['richardville', 'Richardville'],
  ['skane', 'Skane'],
  ['s red river', 'South Red River'],
  ['south red river', 'South Red River'],
  ['springbrook', 'Springbrook'],
  ['st joseph', 'St. Joseph'],
  ['st. joseph', 'St. Joseph'],
  ['st vincent', 'St. Vincent'],
  ['st. vincent', 'St. Vincent'],
  ['svea', 'Svea'],
  ['tegner', 'Tegner'],
  ['teien', 'Teien'],
  ['thompson', 'Thompson'],
]);

const KITTSON_CITY_NAMES: ReadonlyMap<string, string> = new Map([
  ['donaldson', 'Donaldson'],
  ['hallock', 'Hallock'],
  ['halma', 'Halma'],
  ['humboldt', 'Humboldt'],
  ['karlstad', 'Karlstad'],
  ['kennedy', 'Kennedy'],
  ['lk bronson', 'Lake Bronson'],
  ['lake bronson', 'Lake Bronson'],
  ['lancaster', 'Lancaster'],
  ['st vincent', 'St. Vincent'],
  ['st. vincent', 'St. Vincent'],
]);

/**
 * Parses Kittson County's `2024 Twp-City List.xlsx` pipe-delimited rows produced by
 * `extractXlsxLines`, keeping only continuing elected township seats past `readOn`, holding
 * pre-2027 cities until a post-handover edition, and enforcing Minnesota's March 2027 township
 * turnover hold.
 */
function parseKittsonLocalDirectory(
  options: ParseCountyDirectoryOptions,
  editionDate: string | null,
  isUndated: boolean,
): CountyDirectoryParseResult {
  const { entry, lines, sourceUrl, readOn } = options;
  const turnoverHoldOn = entry.turnover_hold_on ?? null;
  const editionIso =
    editionDate !== null ? (normalizeTermEndIso(editionDate) ?? editionDate) : null;
  const turnoverHoldActive =
    turnoverHoldOn !== null &&
    readOn >= turnoverHoldOn &&
    (editionIso === null || editionIso < turnoverHoldOn);

  const mnCityHandoverOn = '2027-01-04';
  const mnCityEffectiveOn = '2027-01-05';
  const isMnPostHandoverEdition =
    editionDate !== null &&
    ((/^\d{4}$/u.test(editionDate) && Number(editionDate) >= 2027) ||
      (editionIso !== null && editionIso > mnCityHandoverOn));
  const mnCityHoldActive = !isMnPostHandoverEdition || readOn < mnCityEffectiveOn;

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let expiredTermRows = 0;
  let heldTurnoverRows = 0;
  let inCities = false;

  for (const rawLine of lines) {
    const parts = rawLine.split('|').map((c) => words(c));
    if (parts.length < 3) continue;
    const rawUnit = parts[0] ?? '';
    const rawOffice = parts[1] ?? '';
    const rawHolder = parts[2] ?? '';
    const rawTerm = parts[3] ?? '';
    if (rawUnit === '' || rawOffice === '' || rawHolder === '') continue;
    if (/@|\bappt\b|\bappointed\b|\boffice\s+clerk\b/iu.test(`${rawOffice} ${rawHolder}`)) {
      continue;
    }

    const unitKey = rawUnit
      .toLowerCase()
      .replace(/\s+(?:township|twp\.?|city)$/iu, '')
      .trim();
    if (unitKey === 'donaldson' || /\b(?:mayor|council)\b/iu.test(rawOffice)) {
      inCities = true;
    }

    const unitKind: DirectoryUnitKind | null = inCities
      ? KITTSON_CITY_NAMES.has(unitKey)
        ? 'city'
        : null
      : KITTSON_TOWNSHIP_NAMES.has(unitKey)
        ? 'township'
        : KITTSON_CITY_NAMES.has(unitKey)
          ? 'city'
          : null;
    if (unitKind === null) continue;
    const canonicalName =
      unitKind === 'city'
        ? (KITTSON_CITY_NAMES.get(unitKey) ?? normalizeCase(rawUnit))
        : (KITTSON_TOWNSHIP_NAMES.get(unitKey) ?? normalizeCase(rawUnit));

    if (unitKind === 'city' && mnCityHoldActive) {
      heldTurnoverRows += 1;
      continue;
    }

    const cleanedOffice = rawOffice.toLowerCase();
    let officeTitle: string;
    let bodyName: string | null = null;
    if (/^supervisor\b/iu.test(cleanedOffice)) {
      officeTitle = 'Supervisor';
      bodyName = 'Town Board of Supervisors';
    } else if (/^clerk\s*\/\s*treas/iu.test(cleanedOffice)) {
      officeTitle = 'Clerk-Treasurer';
    } else if (/^clerk$/iu.test(cleanedOffice)) {
      officeTitle = 'Clerk';
    } else if (/^treas(?:urer)?$/iu.test(cleanedOffice)) {
      officeTitle = 'Treasurer';
    } else if (/^mayor$/iu.test(cleanedOffice)) {
      officeTitle = 'Mayor';
    } else if (/^council/iu.test(cleanedOffice)) {
      officeTitle = 'Council Member';
      bodyName = 'City Council';
    } else {
      continue;
    }

    const cleanHolder = withoutContact([rawHolder]).join(' ').trim();
    const holder = holderName(cleanHolder);
    if (holder === null || isNonPersonDirectoryPhrase(holder.full)) continue;

    const termEnd =
      rawTerm !== ''
        ? (parseCountyTermEnd(rawTerm, { state: 'MN', unitKind }) ??
          (/^\d{4}-\d{2}-\d{2}$/u.test(rawTerm) ? rawTerm : null))
        : null;
    if (termEnd === null) {
      expiredTermRows += 1;
      continue;
    }
    const normEnd = normalizeTermEndIso(termEnd, { state: 'MN', unitKind }) ?? termEnd;
    if (normEnd <= readOn) {
      expiredTermRows += 1;
      continue;
    }
    if (unitKind === 'township' && turnoverHoldActive) {
      heldTurnoverRows += 1;
      continue;
    }

    const dedupe = `${unitKind}|${canonicalName}|${officeTitle}|${holder.full.toLowerCase()}|${normEnd}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: {
          state: 'MN',
          name: unitKind === 'township' ? `${canonicalName} Township` : canonicalName,
          kind: unitKind,
          county: entry.county,
        },
        officeTitle,
        bodyName,
        seat: null,
        holder,
        role: null,
        party: null,
        termStart: null,
        termEnd: normEnd,
        termYears: null,
        staggered: null,
        selection: null,
        sourceUrl,
        quote:
          `${canonicalName} ${unitKind === 'township' ? 'Township' : ''} | ${officeTitle} | ${holder.full} | ${normEnd}`.replace(
            /\s+\|/gu,
            ' |',
          ),
        readOn,
        asOf: isUndated ? null : editionDate,
      }),
    );
  }

  return {
    rows,
    unreadLines: [],
    diagnostics: {
      editionDate,
      refusedPreElectionEdition: false,
      heldFutureEdition: false,
      turnoverHoldActive,
      heldTurnoverRows,
      expiredTermRows,
      refusedPlaceNames: [],
      rejectedFirms: [],
      missingPlacesInText: [],
      overSeatBodies: [],
      countyBoard: null,
      guardFailed: false,
    },
  };
}

const PA_LAWRENCE_SCHOOL_DISTRICTS: ReadonlyMap<string, string> = new Map([
  ['new castle area', 'New Castle Area School District'],
  ['ellwood city area', 'Ellwood City Area School District'],
  ['laurel', 'Laurel School District'],
  ['mohawk area', 'Mohawk Area School District'],
  ['neshannock township', 'Neshannock Township School District'],
  ['shenango area', 'Shenango Area School District'],
  ['union area', 'Union Area School District'],
  ['wilmington area', 'Wilmington Area School District'],
]);

function stripPaLawrenceHolderPii(raw: string): string {
  // Cut before street numbers, PO boxes, municipal building labels, phone numbers, and `(Appt. ...)` tags.
  let cleaned = raw.replace(/\(\s*app(?:t\.?|ointed)?[^)]*\)?/giu, ' ');
  cleaned = cleaned.replace(
    /\b(?:city\s+building|municipal\s+bldg\.?|borough\s+bldg\.?|borough\s+building|s\.n\.p\.j\.\s+recreation\s+center|p\.?\s*o\.?\s*box|\d{1,5}\s+[A-Za-z0-9]+|\d{3}[-.\s]?\d{3}[-.\s]?\d{4}).*$/iu,
    '',
  );
  // Also cut bare street-number starts like `724946-2560`.
  cleaned = cleaned.replace(/\b\d{3,}.*$/u, '');
  return words(cleaned).replace(/[,;:\s]+$/u, '');
}

/**
 * Parses Lawrence County, PA official Voter Services PDFs (`Township-Supervisors.pdf`,
 * `School-Boards.pdf`, `Mayors.pdf`, `Tax-Collectors.pdf`). Strips all residential addresses and
 * phone numbers in memory and filters out every expired term relative to `readOn`.
 */
function parsePaLawrencePdfDirectory(
  options: ParseCountyDirectoryOptions,
  editionDate: string | null,
  isUndated: boolean,
): CountyDirectoryParseResult {
  const { entry, lines, sourceUrl, readOn } = options;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let expiredTermRows = 0;

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let headerTermEnd: string | null = null;
  let pendingNamePrefix: string | null = null;

  const isSchool = entry.directory === 'pa-lawrence-school-boards';
  const isMayor = entry.directory === 'pa-lawrence-mayors';
  const isTax = entry.directory === 'pa-lawrence-tax-collectors';

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    // Header lines (e.g. `TAX COLLECTORS: TERMS EXPIRE JANUARY 1, 2026`, `TOWNSHIP SUPERVISORS`,
    // `SCHOOL DIRECTORS: TERM EXPIRES 1ST MONDAY OF DECEMBER OF THE YEAR SHOWN`, `MAYORS: ...`).
    const taxHeader =
      /^TAX\s+COLLECTORS\s*:\s*TERMS?\s+EXPIRE\s+JANUARY\s+1,?\s*(20\d{2})\b/iu.exec(line);
    if (taxHeader?.[1] !== undefined) {
      headerTermEnd = `${taxHeader[1]}-01-01`;
      pendingNamePrefix = null;
      continue;
    }
    if (
      /^(?:TOWNSHIP\s+SUPERVISORS|SCHOOL\s+DIRECTORS\b|MAYORS\b|TAX\s+COLLECTORS\b)/iu.test(line)
    ) {
      pendingNamePrefix = null;
      continue;
    }
    // Skip address continuation lines that start with a street number, PO Box, or building number.
    if (/^(?:\d{1,5}\s+|p\.?\s*o\.?\s*box\b)/iu.test(line)) {
      pendingNamePrefix = null;
      continue;
    }

    // Check municipality or school district heading.
    if (isSchool) {
      const schoolKey = line.toLowerCase();
      const schoolName = PA_LAWRENCE_SCHOOL_DISTRICTS.get(schoolKey);
      if (schoolName !== undefined) {
        currentUnit = { name: schoolName, kind: 'school_district' };
        pendingNamePrefix = null;
        continue;
      }
    } else {
      const cityMatch = /^CITY\s+OF\s+([A-Z][A-Z .'-]+?)(?:\s+ADDRESS\b.*)?$/iu.exec(line);
      if (cityMatch?.[1] !== undefined) {
        currentUnit = { name: normalizeCase(words(cityMatch[1])), kind: 'city' };
        pendingNamePrefix = null;
        continue;
      }
      const twpMatch = /^([A-Z][A-Z .'-]+?)\s+TOWNSHIP$/iu.exec(line);
      if (twpMatch?.[1] !== undefined) {
        currentUnit = { name: `${normalizeCase(words(twpMatch[1]))} Township`, kind: 'township' };
        pendingNamePrefix = null;
        continue;
      }
      const boroMatch = /^([A-Z][A-Z0-9 .'-]+?)\s+BOROUGH$/iu.exec(line);
      if (boroMatch?.[1] !== undefined) {
        const rawBoro = words(boroMatch[1]);
        const boroName = /^s\.n\.p\.j\.$/iu.test(rawBoro) ? 'S.N.P.J.' : normalizeCase(rawBoro);
        currentUnit = { name: `${boroName} Borough`, kind: 'borough' };
        pendingNamePrefix = null;
        continue;
      }
    }

    if (currentUnit === null) continue;

    // Handle split uppercase person-name wrap inside School-Boards.pdf (e.g. `S. SET` / `H HILL 1144 ... 2027`).
    if (!/\d/u.test(line) && /^[A-Z][A-Z.\s'-]{1,18}$/u.test(line)) {
      pendingNamePrefix = pendingNamePrefix !== null ? `${pendingNamePrefix}${line}` : line;
      continue;
    }

    const combinedLine = pendingNamePrefix !== null ? `${pendingNamePrefix}${line}` : line;
    pendingNamePrefix = null;

    let termEnd: string | null = null;
    if (isTax) {
      termEnd = headerTermEnd;
    } else {
      const yearMatch = /\b(20\d{2})\s*$/u.exec(combinedLine);
      if (yearMatch?.[1] === undefined) continue;
      const year = yearMatch[1];
      termEnd = isSchool ? `${year}-12-06` : `${year}-01-01`;
    }
    if (termEnd === null) continue;

    const rawName = stripPaLawrenceHolderPii(combinedLine);
    const holder = holderName(normalizeCase(rawName));
    if (holder === null || isNonPersonDirectoryPhrase(holder.full)) continue;

    if (
      !isSeatNotVotedSinceEdition({
        editionDate: entry.edition_date ?? editionDate,
        lastElectionDate: entry.last_election_date,
        termEnd,
        readOn,
        state: 'PA',
        unitKind: currentUnit.kind,
      }) ||
      isTermEndBeyondReaderFloor(termEnd, readOn)
    ) {
      expiredTermRows += 1;
      continue;
    }

    const officeTitle = isSchool
      ? 'School Director'
      : isMayor
        ? 'Mayor'
        : isTax
          ? 'Tax Collector'
          : 'Township Supervisor';
    const bodyName = isSchool
      ? 'Board of School Directors'
      : !isMayor && !isTax
        ? 'Board of Supervisors'
        : null;

    const dedupe = `${currentUnit.kind}|${currentUnit.name}|${officeTitle}|${holder.full.toLowerCase()}|${termEnd}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);

    rows.push(
      directoryRow({
        directory: entry.directory,
        unit: {
          state: 'PA',
          name: currentUnit.name,
          kind: currentUnit.kind,
          county: entry.county,
        },
        officeTitle,
        bodyName,
        seat: null,
        holder,
        role: null,
        party: null,
        termStart: null,
        termEnd,
        termYears: null,
        staggered: null,
        selection: null,
        sourceUrl,
        quote: `${currentUnit.name} | ${officeTitle} | ${holder.full} | ${termEnd}`,
        readOn,
        asOf: isUndated ? null : editionDate,
      }),
    );
  }

  return {
    rows,
    unreadLines: [],
    diagnostics: {
      editionDate,
      refusedPreElectionEdition: false,
      heldFutureEdition: false,
      turnoverHoldActive: false,
      heldTurnoverRows: 0,
      expiredTermRows,
      refusedPlaceNames: [],
      rejectedFirms: [],
      missingPlacesInText: [],
      overSeatBodies: [],
      countyBoard: null,
      guardFailed: false,
    },
  };
}

export function parseCountyLocalDirectory(
  options: ParseCountyDirectoryOptions,
): CountyDirectoryParseResult {
  const { entry, lines, sourceUrl, readOn, units, extraPlaceNames, expectedPlaces, seatLimits } =
    options;
  const rawText = lines.join('\n');
  const rawTextDate = extractEditionDateFromText(rawText);
  const textDate =
    rawTextDate !== null &&
    DYNAMIC_CLOCK_DATE_DIRECTORIES.has(entry.directory) &&
    rawTextDate === readOn
      ? null
      : rawTextDate;
  const editionDate = resolveEditionDate(
    entry.edition_date,
    textDate ?? options.embeddedDocumentDate ?? null,
  );
  const isUndated = editionDate === null;

  if (
    entry.directory === 'mn-hubbard-local-directory' &&
    /\bTownship\s+(?:Clerk|Treasurer|Assessor|Supervisor|Deputy\s+\w+)\b/u.test(rawText)
  ) {
    return parseHubbardTownshipGrid(options);
  }

  const diagnosticsMut = {
    refusedPlaceNames: [] as string[],
    rejectedFirms: [] as string[],
  };

  if (entry.enabled === false) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        refusedPreElectionEdition: false,
        heldFutureEdition: false,
        turnoverHoldActive: false,
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        countyBoard: null,
        guardFailed: true,
      },
    };
  }

  if (entry.directory === 'mn-roseau-local-directory') {
    return parseRoseauTownshipDirectory(options, editionDate, isUndated);
  }

  if (entry.directory === 'mn-kittson-local-directory') {
    return parseKittsonLocalDirectory(options, editionDate, isUndated);
  }

  if (
    entry.directory === 'pa-lawrence-township-supervisors' ||
    entry.directory === 'pa-lawrence-school-boards' ||
    entry.directory === 'pa-lawrence-mayors' ||
    entry.directory === 'pa-lawrence-tax-collectors'
  ) {
    return parsePaLawrencePdfDirectory(options, editionDate, isUndated);
  }

  // Hold future editions whose effective date has not arrived yet (e.g. Warren NY for 2027).
  if (entry.effective_from !== null && entry.effective_from > readOn) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        refusedPreElectionEdition: false,
        heldFutureEdition: true,
        turnoverHoldActive: false,
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        countyBoard: null,
        guardFailed: true,
      },
    };
  }

  // Unified undated-page guard: if the page carries no date and its last known modification
  // predates the configured last election, refuse to emit stale seats.
  if (
    isUndated &&
    entry.last_election_date !== null &&
    options.lastPageChangeDate !== undefined &&
    options.lastPageChangeDate !== null &&
    options.lastPageChangeDate < entry.last_election_date
  ) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate: null,
        refusedPreElectionEdition: true,
        heldFutureEdition: false,
        turnoverHoldActive: false,
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        countyBoard: null,
        guardFailed: true,
      },
    };
  }

  // Refuse editions strictly older than the configured last election date, except for verified
  // staggered old editions where we read the file and emit ONLY seats proven NOT voted since
  // `editionDate`.
  const editionPredatesElection =
    entry.last_election_date !== null &&
    editionDate !== null &&
    !isDirectoryEditionCurrent(editionDate, entry.last_election_date);
  const oldEditionMode =
    editionPredatesElection &&
    (options.allowPartialOldEdition === true ||
      OLD_EDITION_PARTIAL_READ_DIRECTORIES.has(entry.directory));
  if (editionPredatesElection && !oldEditionMode) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        refusedPreElectionEdition: true,
        heldFutureEdition: false,
        turnoverHoldActive: false,
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        missingPlacesInText: [],
        overSeatBodies: [],
        countyBoard: null,
        guardFailed: true,
      },
    };
  }

  // Spring-election turnover hold (e.g. WI municipal names stop being sure on 2027-04-20,
  // MN township terms end after 2027-03-09). County board rows (terms to 2028) stay valid.
  const turnoverHoldOn = entry.turnover_hold_on ?? null;
  const editionIso =
    editionDate !== null ? (normalizeTermEndIso(editionDate) ?? editionDate) : null;
  const turnoverHoldActive =
    turnoverHoldOn !== null &&
    readOn >= turnoverHoldOn &&
    (editionIso === null || editionIso < turnoverHoldOn);

  // Minnesota city terms turn over on the first Monday in January (2027-01-04): take city rows
  // only from editions made after 2027-01-04 (or 2027+ annual editions) once 2027-01-05 arrives.
  const mnCityHandoverOn = '2027-01-04';
  const mnCityEffectiveOn = '2027-01-05';
  const isMnPostHandoverEdition =
    editionDate !== null &&
    ((/^\d{4}$/u.test(editionDate) && Number(editionDate) >= 2027) ||
      (editionIso !== null && editionIso > mnCityHandoverOn));
  const mnCityHoldActive =
    entry.state === 'MN' && (!isMnPostHandoverEdition || readOn < mnCityEffectiveOn);

  const { placeNames, expectedPlaces: censusPlaces } = buildCountyPlaceIndex(
    entry,
    units,
    extraPlaceNames,
    expectedPlaces,
  );

  // Pre-scan all unit headings in the document and add them to the place-name refusal set so no
  // unit/place name printed in the file can ever be read as a person.
  for (const line of lines) {
    const classified = classifyUnitHeading(line, entry.skip_words);
    if (classified?.kind === 'unit') {
      placeNames.add(classified.name.toLowerCase());
      const norm = normalizePlaceKey(classified.name);
      if (norm !== '') placeNames.add(norm);
    }
  }

  const allowedKinds = new Set<string>(entry.expected_kinds);
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let expiredTermRows = 0;
  let heldTurnoverRows = 0;

  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let headingDefaultSeat: string | null = null;
  let sectionKindHint: DirectoryUnitKind | null = null;
  let currentOffice: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
  } | null = null;
  let pendingTermEnd: string | null = null;
  let matrixColumns: readonly (ClassifiedOffice | null)[] | null = null;
  const defaultTabularKind: DirectoryUnitKind = entry.expected_kinds[0] ?? 'township';

  const resolveBareCensusUnit = (
    rawCell: string,
  ): { readonly name: string; readonly kind: DirectoryUnitKind } | null => {
    const norm = normalizePlaceKey(rawCell);
    if (norm === '' || norm.length < 3 || /\d|@/u.test(rawCell)) return null;
    const matches = censusPlaces.filter(
      (p) => allowedKinds.has(p.kind) && normalizePlaceKey(p.name) === norm,
    );
    if (matches.length !== 1) return null;
    const only = matches[0];
    return only !== undefined ? { name: only.name, kind: only.kind } : null;
  };

  const splitTableUnitOfficeCell = (
    rawCell: string,
  ): {
    readonly unit: { readonly name: string; readonly kind: DirectoryUnitKind };
    readonly office: ClassifiedOffice;
  } | null => {
    const resolvePair = (
      unitCandidate: string,
      officeCandidate: string,
    ): {
      readonly unit: { readonly name: string; readonly kind: DirectoryUnitKind };
      readonly office: ClassifiedOffice;
    } | null => {
      const explicitUnit = classifyUnitHeading(unitCandidate, entry.skip_words);
      if (explicitUnit?.kind === 'unit') {
        const office = classifyOfficeHeading(
          officeCandidate,
          explicitUnit.unitKind,
          entry.skip_words,
          entry.state,
        );
        if (office !== null) {
          return { unit: { name: explicitUnit.name, kind: explicitUnit.unitKind }, office };
        }
        return null;
      }
      // Bare place name inside the office cell (e.g. `Wilna - Councilperson`): resolve ONLY when it
      // unambiguously matches a single expected Census place in `entry.expected_kinds`.
      const onlyMatch = resolveBareCensusUnit(unitCandidate);
      if (onlyMatch === null) return null;
      const office = classifyOfficeHeading(
        officeCandidate,
        onlyMatch.kind,
        entry.skip_words,
        entry.state,
      );
      if (office === null) return null;
      return { unit: onlyMatch, office };
    };

    const cleaned = words(rawCell);
    if (cleaned === '') return null;

    // 1. Dash-delimited (`Town of Wilna - Councilperson`, `Wilna - Councilperson`, `Supervisor - Town of Amherst`).
    const dashMatch = /^([A-Za-z][A-Za-z0-9 ./#'&-]{1,70}?)\s+[-–—]\s+(.+)$/u.exec(cleaned);
    if (dashMatch?.[1] && dashMatch[2]) {
      const left = words(dashMatch[1]);
      const right = words(dashMatch[2]);
      if (left !== '' && right !== '') {
        const forward = resolvePair(left, right);
        if (forward !== null) return forward;
        const reversed = resolvePair(right, left);
        if (reversed !== null) return reversed;
      }
    }

    // 2. Comma-delimited (`Town of Amherst, Supervisor` or `Supervisor, Town of Amherst`).
    const commaMatch = /^([A-Za-z][A-Za-z0-9 ./#'&-]{1,70}?),\s+(.+)$/u.exec(cleaned);
    if (commaMatch?.[1] && commaMatch[2]) {
      const left = words(commaMatch[1]);
      const right = words(commaMatch[2]);
      if (left !== '' && right !== '') {
        const forward = resolvePair(left, right);
        if (forward !== null) return forward;
        const reversed = resolvePair(right, left);
        if (reversed !== null) return reversed;
      }
    }

    // 3. Embedded `<City of X> <City Council Member...>` form (e.g. Yolo County All Elected Officials table).
    const cityPrefixOffice =
      /^(city|town|village|borough)\s+of\s+([A-Za-z][A-Za-z .'-]{1,50}?)\s+((?:city|town|village|borough)\s+council(?:\s+member)?|council\s*member|mayor|alder(?:person|man|woman)|clerk|treasurer)\b(.*)$/iu.exec(
        cleaned,
      );
    if (cityPrefixOffice?.[1] && cityPrefixOffice[2] && cityPrefixOffice[3]) {
      const unitKind = cityPrefixOffice[1].toLowerCase() as 'city' | 'town' | 'village' | 'borough';
      const unitName = normalizeCase(cityPrefixOffice[2]);
      const officeText = words(`${cityPrefixOffice[3]}${cityPrefixOffice[4] ?? ''}`);
      const office = classifyOfficeHeading(officeText, unitKind, entry.skip_words, entry.state);
      if (office !== null) {
        return { unit: { name: unitName, kind: unitKind }, office };
      }
    }

    // 4. Embedded `<District/School Name>[, <Seat>] <Office Title>` form
    //    (e.g. `Davis Joint Unified School District, Trustee Area 1 Governing Board Member`,
    //     `Cacheville Community Services District Director`, `North Delta Water Agency, Division 4 Director`).
    const districtOffice =
      /^(.+?\b(?:unified\s+school\s+district|union\s+elementary\s+school\s+district|union\s+school\s+district|elementary\s+school\s+district|high\s+school\s+district|joint\s+unified\s+school\s+district|community\s+college\s+district|school\s+district|board\s+of\s+education|community\s+services\s+district|fire\s+protection\s+district|water\s+(?:control\s+|conservation\s+)?district|water\s+agency|irrigation\s+district|drainage\s+district|sanitary\s+district|recreation\s+(?:and|&)\s+park\s+district|hospital\s+district|healthcare\s+district|cemetery\s+district|reclamation\s+district|municipal\s+utility\s+district|public\s+utility\s+district|transit\s+district|library\s+district|district))(?:\s*,\s*|\s+)(.+)$/iu.exec(
        cleaned,
      );
    if (districtOffice?.[1] && districtOffice[2]) {
      const unitText = words(districtOffice[1]);
      const officeText = words(districtOffice[2]);
      const explicitUnit = classifyUnitHeading(unitText, entry.skip_words);
      if (explicitUnit?.kind === 'unit') {
        const office = classifyOfficeHeading(
          officeText,
          explicitUnit.unitKind,
          entry.skip_words,
          entry.state,
        );
        if (office !== null) {
          return { unit: { name: explicitUnit.name, kind: explicitUnit.unitKind }, office };
        }
      }
    }

    // 5. Space-joined embedded unit + office (e.g. Erie `Town of Amherst Supervisor`,
    // `Amherst Town Supervisor`, `Village of Alden Mayor`, `Alden Village Trustee`,
    // `Town of Amherst Highway Superintendent`, `Amherst Town Justice`).
    const embeddedOfficeTail =
      /\s+((?:(?:town|village|city)\s+)?(?:supervisor|council\s*(?:member|man|woman|person|men|women|persons)?|town\s+board(?:\s+members?)?|board\s+members?|mayor|trustees?|clerk(?:\s*[-/]\s*(?:tax\s+)?(?:collector|treasurer))?|treasurer|tax\s+collector|collector\s+of\s+taxes|receiver\s+of\s+taxes|(?:highway|hwy\.?)\s+(?:dept\.?\s+)?(?:superintendent|supt\.?)|(?:superintendent|supt\.?)\s+(?:of\s+)?highways?|justices?|alder(?:person|man|woman|men)?)(?:\s*\([^)]*\))?)$/iu.exec(
        cleaned,
      );
    if (embeddedOfficeTail?.[1] !== undefined && embeddedOfficeTail.index > 0) {
      const left = words(cleaned.slice(0, embeddedOfficeTail.index));
      const right = words(embeddedOfficeTail[1]);
      if (left !== '' && right !== '') {
        const forward = resolvePair(left, right);
        if (forward !== null) return forward;
      }
    }

    const prefixUnitEmbedded =
      /^((?:city|town|village|borough|township)\s+of\s+[A-Za-z][A-Za-z .'-]{1,45}?)\s+((?:town|village|city)?\s*(?:supervisor|council.*|town\s+board.*|mayor|trustee.*|clerk.*|treasurer|tax\s+collector|receiver\s+of\s+taxes|highway.*|superintendent.*|supt\..*|justice.*|alder.*))$/iu.exec(
        cleaned,
      );
    if (prefixUnitEmbedded?.[1] && prefixUnitEmbedded[2]) {
      const forward = resolvePair(words(prefixUnitEmbedded[1]), words(prefixUnitEmbedded[2]));
      if (forward !== null) return forward;
    }

    return null;
  };

  type TabularHeaderMap = {
    readonly dropCols: ReadonlySet<number>;
    readonly unitCol: number;
    readonly officeCol: number;
    readonly nameCol: number;
    readonly firstCol: number;
    readonly middleCol: number;
    readonly lastCol: number;
    readonly partyCol: number;
    readonly termStartCol: number;
    readonly termEndCol: number;
    readonly termLengthCol: number;
  };

  let tableColMap: TabularHeaderMap | null = null;

  const detectTabularHeaderMap = (cells: readonly string[]): TabularHeaderMap | null => {
    if (cells.length < 3) return null;
    const dropCols = new Set<number>();
    let unitCol = -1;
    let officeCol = -1;
    let nameCol = -1;
    let firstCol = -1;
    let middleCol = -1;
    let lastCol = -1;
    let partyCol = -1;
    let termStartCol = -1;
    let termEndCol = -1;
    let termLengthCol = -1;
    let hits = 0;

    cells.forEach((raw, idx) => {
      const h = words(raw).toLowerCase();
      if (h === '') return;
      if (
        /\b(?:voter\s*(?:id|no\.?|#|number)|address|street|mailing|residence|phone|tel|cell|fax|email|e-mail|zip)\b/iu.test(
          h,
        )
      ) {
        dropCols.add(idx);
        hits += 1;
        return;
      }
      if (
        unitCol < 0 &&
        /^(?:municipality|township|town|city|village|jurisdiction|unit|place|local\s+unit|city\/town\/village|town\/village\/city|district)$/iu.test(
          h,
        )
      ) {
        unitCol = idx;
        hits += 1;
      } else if (
        officeCol < 0 &&
        /^(?:office|title|position|role|office\s+title|elected\s+office)$/iu.test(h)
      ) {
        officeCol = idx;
        hits += 1;
      } else if (firstCol < 0 && /^(?:first(?:\s*name)?|fname)$/iu.test(h)) {
        firstCol = idx;
        hits += 1;
      } else if (middleCol < 0 && /^(?:middle(?:\s*name|\s*initial)?|m\.?i\.?)$/iu.test(h)) {
        middleCol = idx;
        hits += 1;
      } else if (lastCol < 0 && /^(?:last(?:\s*name)?|lname|surname)$/iu.test(h)) {
        lastCol = idx;
        hits += 1;
      } else if (
        nameCol < 0 &&
        /^(?:name|full\s*name|official|officer|incumbent|member|holder|office\s*holder)$/iu.test(h)
      ) {
        nameCol = idx;
        hits += 1;
      } else if (partyCol < 0 && /^(?:party|pol\.?\s*party|affiliation)$/iu.test(h)) {
        partyCol = idx;
        hits += 1;
      } else if (
        termStartCol < 0 &&
        /^(?:begins?|term\s+begins?|start(?:\s+date)?|term\s+start|from)$/iu.test(h)
      ) {
        termStartCol = idx;
        hits += 1;
      } else if (
        termEndCol < 0 &&
        /^(?:expires?|term\s+exp(?:ires?)?|end(?:\s+date)?|term\s+end|term\s+up|exp\.?|ends?|thru|through)$/iu.test(
          h,
        )
      ) {
        termEndCol = idx;
        hits += 1;
      } else if (termLengthCol < 0 && /^(?:length|term\s+length|term|yrs?\.?|years?)$/iu.test(h)) {
        termLengthCol = idx;
        hits += 1;
      }
    });

    const hasNameSpec = nameCol >= 0 || (firstCol >= 0 && lastCol >= 0);
    if (hits < 2 || (!hasNameSpec && officeCol < 0)) return null;
    return {
      dropCols,
      unitCol,
      officeCol,
      nameCol,
      firstCol,
      middleCol,
      lastCol,
      partyCol,
      termStartCol,
      termEndCol,
      termLengthCol,
    };
  };

  const TERM_LENGTH_CELL_RE = /^(?:\d{1,2}\s*(?:yr|yrs|year|years)\.?|\d{1,2})$/iu;

  const isDateOrYearCell = (cell: string): boolean =>
    /^(?:20\d{2}|20\d{2}-\d{2}-\d{2}|\d{1,2}[/-]\d{1,2}[/-](?:20)?\d{2}|\d{1,2}\/20\d{2}|20\d{2}\s*[-–—]\s*20\d{2})$/u.test(
      cell,
    );

  const isSinglePartyCell = (cell: string): boolean =>
    !/\d/u.test(cell) &&
    /^(?:[RDILC]|Rep\.?|Dem\.?|Ind\.?|Con\.?|Lib\.?|WFP|Republican|Democratic|Democrat|Conservative|Independent|Working\s+Families|Nonpartisan|Blank|None)$/iu.test(
      cell,
    );

  const isPurePiiCell = (cell: string): boolean => {
    const cleaned = words(cell);
    if (cleaned === '') return true;
    if (/^(?:NY)?\d{5,12}$/u.test(cleaned)) return true;
    if (
      /^(?:p\.?o\.?\s*box|\d{1,5}\s+[A-Za-z]|voter\s*(?:id|no\.?|#|number)|\S+@\S+)/iu.test(cleaned)
    ) {
      return true;
    }
    const cut = INLINE_CONTACT_CUT_RE.exec(cleaned);
    return cut !== null && cut.index === 0;
  };

  /**
   * Extracts holder name, termEnd, and party from arbitrary trailing table cells (e.g. Clinton
   * `Office | 4 yr. | 12/31/2027 | Jane Sample | R`, Tioga `Office | 4 yrs | 2027 | Jane Sample`,
   * Warren `TOWN OF BOLTON | Supervisor | 01/01/2026 | 12/31/2027 | 12345678 | Sarah | A | Taylor`,
   * Onondaga `Town of Camillus | Supervisor | 98765432 | Jane Sample | 123 Main St | R | 2027`).
   * Drops all pure PII cells (voter numbers, addresses, phones, emails) immediately before selecting;
   * mixed cells (`Name 123 Main St`) have their inline PII stripped inside `extractHolderLineFields`.
   */
  const extractFlexibleTableRowFields = (
    restCells: readonly string[],
    unitKind: DirectoryUnitKind,
  ): {
    readonly holderText: string;
    readonly termEnd: string | null;
    readonly party: string | null;
  } => {
    const termEndDay = unitKind !== 'county' ? (entry.term_end_day?.[unitKind] ?? null) : null;
    let termEnd: string | null = null;
    let party: string | null = null;
    const nameTokens: string[] = [];

    for (const rawCell of restCells) {
      const cell = words(rawCell);
      if (cell === '' || isPurePiiCell(cell)) continue;
      if (TERM_LENGTH_CELL_RE.test(cell)) continue;
      if (isSinglePartyCell(cell)) {
        const p = normalizeParty(cell);
        if (p !== null && party === null) party = p;
        continue;
      }
      if (isDateOrYearCell(cell)) {
        const parsed = parseCountyTermEnd(cell, {
          state: entry.state,
          unitKind,
          termEndDay,
        });
        if (parsed !== null) termEnd = parsed;
        continue;
      }
      nameTokens.push(cell);
    }

    let holderText = '';
    if (nameTokens.length === 1) {
      holderText = nameTokens[0] ?? '';
    } else if (nameTokens.length >= 2) {
      // Check if nameTokens are split First / [Middle] / Last cells (e.g. Warren: `Sarah | A | Taylor`).
      const singleWordParts = nameTokens.filter((t) => /^[A-Za-z][A-Za-z'.-]{0,30}$/u.test(t));
      if (singleWordParts.length === nameTokens.length && nameTokens.length <= 3) {
        holderText = words(nameTokens.join(' '));
      } else {
        // Otherwise pick the first cell that yields a clean name after contact stripping.
        holderText = nameTokens[0] ?? '';
        for (const extra of nameTokens.slice(1)) {
          const parsedTerm = parseCountyTermEnd(extra, {
            state: entry.state,
            unitKind,
            termEndDay,
          });
          if (parsedTerm !== null) termEnd = parsedTerm;
        }
      }
    }

    return { holderText, termEnd, party };
  };

  /**
   * Strips voter numbers, street/home addresses, PO boxes, city/state/ZIP, phones, and emails
   * in-place before parsing single-line voter reports (Oneida, Onondaga).
   */
  const scrubInlineVoterPii = (raw: string): string =>
    words(
      raw
        .replace(/\bvoter\s*(?:id|no\.?|#|number)\s*:?\s*(?:NY)?\d{5,}\b/giu, ' ')
        .replace(/\bNY\d{6,}\b/gu, ' ')
        .replace(/\b\d{6,}\b/gu, ' ')
        .replace(/\S+@\S+/gu, ' ')
        .replace(/\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b/gu, ' ')
        .replace(/\b\d{3}[-.)/]\s*\d{3}[-.]\d{4}\b/gu, ' ')
        .replace(
          /\bp\.?o\.?\s*box\s+\S+(?:\s+[A-Za-z .'-]+,?\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/giu,
          ' ',
        )
        .replace(
          /\b\d{1,5}\s+(?:[NSEW]\.?\s+)?(?:(?:county|state|co\.?|st\.?|ny|us)\s+)?(?:route|rte\.?|rt\.?|hwy|highway)\s*\d+(?:,?\s+[A-Za-z .'-]+,?\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/giu,
          ' ',
        )
        .replace(
          /\b\d{1,5}\s+[A-Za-z][A-Za-z.'\s-]{1,40}?\s+(?:st(?:reet)?|rd|road|ave(?:nue)?|blvd|boulevard|dr(?:ive)?|ln|lane|way|ct|court|pl|place|cir|circle|pkwy|parkway|trl|trail|ter(?:race)?|tpke|turnpike|ext(?:ension)?|loop|sq(?:uare)?)\.?(?:,?\s+(?:apt\.?|unit|ste\.?|#)\s*[A-Za-z0-9-]+)?(?:,?\s+[A-Za-z .'-]+,?\s*[A-Z]{2}\s+\d{5}(?:-\d{4})?)?/giu,
          ' ',
        )
        .replace(/\b[A-Za-z .'-]+,?\s+NY\s+\d{5}(?:-\d{4})?\b/gu, ' '),
    );

  /**
   * Parses single-line NY voter-system officeholder rows where name, party, place, office, and
   * term dates appear on one line (Oneida: `LAST, FIRST PARTY PLACE OFFICE start end`; Onondaga:
   * single-line with voter number and home address scrubbed first).
   */
  const tryParseSingleLineVoterReport = (rawLine: string): boolean => {
    const scrubbed = scrubInlineVoterPii(rawLine);
    if (scrubbed === '') return false;

    // Locate an explicit municipal unit inside the line (`TOWN OF X`, `VILLAGE OF X`, `CITY OF X`).
    const unitMatch =
      /\b(TOWN|VILLAGE|CITY)\s+OF\s+([A-Za-z][A-Za-z.'-]+(?:\s+[A-Za-z][A-Za-z.'-]+){0,2}?)(?=\s+(?:TOWN|VILLAGE|CITY|SUPERVISOR|COUNCIL|CLERK|HIGHWAY|SUPERINTENDENT|SUPT\.?|HWY\.?|MAYOR|TRUSTEE|JUSTICE|TAX|RECEIVER|COLLECTOR|TREASURER|ALDER|ASSESSOR|DEPUTY|ACTING|ASSOCIATE|PLANNING|ZONING|BOARD)\b)/iu.exec(
        scrubbed,
      );
    if (unitMatch?.[1] === undefined || unitMatch[2] === undefined) return false;

    const unitKind = unitMatch[1].toLowerCase() as 'town' | 'village' | 'city';
    const unitName = normalizeCase(unitMatch[2]);
    const unitObj = { name: unitName, kind: unitKind } as const;
    if (!allowedKinds.has(unitKind)) return true;

    const beforeUnit = words(scrubbed.slice(0, unitMatch.index));
    const afterUnit = words(scrubbed.slice(unitMatch.index + unitMatch[0].length));
    if (afterUnit === '') return false;

    // Extract all dates from the trailing portion; when two dates appear (`start end`), take the last as termEnd.
    const termEndDay = entry.term_end_day?.[unitKind] ?? null;
    const dateMatches = [
      ...afterUnit.matchAll(
        /\b(?:\d{1,2}[/-]\d{1,2}[/-](?:20)?\d{2}|20\d{2}-\d{2}-\d{2}|\d{1,2}\/20\d{2}|20[2-3]\d)\b/gu,
      ),
    ];
    const lastDateRaw = dateMatches.at(-1)?.[0] ?? null;
    const termEnd =
      lastDateRaw !== null
        ? parseCountyTermEnd(lastDateRaw, { state: entry.state, unitKind, termEndDay })
        : null;
    const firstDateIdx = dateMatches[0]?.index ?? afterUnit.length;
    const afterNoDates = words(afterUnit.slice(0, firstDateIdx));

    // Case 1 (Oneida): `LAST, FIRST [MIDDLE] [PARTY] TOWN OF X OFFICE start end`
    if (beforeUnit !== '') {
      const officeClass = classifyOfficeHeading(
        afterNoDates,
        unitKind,
        entry.skip_words,
        entry.state,
      );
      if (officeClass === null) return false;
      if (officeClass.kind === 'closed') return true;

      let party: string | null = null;
      let namePart = beforeUnit;
      const partyTail =
        /(?:\s+|\s*\(\s*)(R|D|I|L|C|REP\.?|DEM\.?|IND\.?|CON\.?|LIB\.?|WFP|REPUBLICAN|DEMOCRATIC|DEMOCRAT|CONSERVATIVE|INDEPENDENT|NONPARTISAN)\s*\)?$/iu.exec(
          namePart,
        );
      if (partyTail?.[1] !== undefined) {
        party = normalizeParty(partyTail[1]);
        namePart = words(namePart.slice(0, partyTail.index));
      }
      if (namePart === '') return false;
      const flipped = namePart.includes(',') ? flipLastFirstName(namePart) : namePart;
      emitHolder(unitObj, officeClass, flipped, termEnd, party);
      return true;
    }

    // Case 2 (Onondaga): `TOWN OF X OFFICE [NAME] [PARTY] start end`
    const officeNameMatch =
      /^((?:(?:town|village|city)\s+)?(?:supervisor|council\s*(?:member|man|woman|person|men|women|persons)?|town\s+board(?:\s+members?)?|mayor|trustees?|clerk(?:\s*[-/]\s*(?:tax\s+)?(?:collector|treasurer))?|treasurer|tax\s+collector|receiver\s+of\s+taxes|(?:highway|hwy\.?)\s+(?:superintendent|supt\.?)|(?:superintendent|supt\.?)\s+(?:of\s+)?highways?|justices?|alder(?:person|man|woman)?))\s+(.+)$/iu.exec(
        afterNoDates,
      );
    if (officeNameMatch?.[1] === undefined || officeNameMatch[2] === undefined) return false;
    const officeClass = classifyOfficeHeading(
      officeNameMatch[1],
      unitKind,
      entry.skip_words,
      entry.state,
    );
    if (officeClass === null) return false;
    if (officeClass.kind === 'closed') return true;

    let namePart = words(officeNameMatch[2]);
    let party: string | null = null;
    const partyTail =
      /(?:\s+|\s*\(\s*)(R|D|I|L|C|REP\.?|DEM\.?|IND\.?|CON\.?|LIB\.?|WFP|REPUBLICAN|DEMOCRATIC|DEMOCRAT|CONSERVATIVE|INDEPENDENT|NONPARTISAN)\s*\)?$/iu.exec(
        namePart,
      );
    if (partyTail?.[1] !== undefined) {
      party = normalizeParty(partyTail[1]);
      namePart = words(namePart.slice(0, partyTail.index));
    }
    if (namePart === '') return false;
    const flipped = namePart.includes(',') ? flipLastFirstName(namePart) : namePart;
    emitHolder(unitObj, officeClass, flipped, termEnd, party);
    return true;
  };

  const OFFICE_HOURS_LINE_RE =
    /^(?:(?:town\s+|village\s+|city\s+)?(?:clerk(?:'s)?\s+)?(?:office\s+|clerk\s+|court\s+|regular\s+|business\s+)?hours\b|hours\s+of\s+operation\b|open\s*:|closed\b|by\s+appointment\b|(?:mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs?(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?|m\s*[-–/]\s*f|m\s*[-–/]\s*th|t\s*[-–/]\s*th)\b.*(?:\d{1,2}(?::\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?|\bclosed\b|\bappt\.?\b|\bappointment\b))/iu;

  const emitHolder = (
    unit: { readonly name: string; readonly kind: DirectoryUnitKind },
    office: {
      readonly officeTitle: string;
      readonly bodyName: string | null;
      readonly seat: string | null;
      readonly role: string | null;
    },
    rawHolderText: string,
    explicitTermEnd: string | null = null,
    explicitParty: string | null = null,
  ) => {
    if (!allowedKinds.has(unit.kind)) return;

    // Support semicolon- or slash-separated multi-member board lines (e.g. `Trustees: Ethan Ross / Chloe Price`),
    // while NEVER splitting `Name / phone` lines (e.g. Essex `Jane Sample / 518-555-0101`).
    if (
      office.bodyName !== null &&
      /[;]|(?:\s+\/\s+)/u.test(rawHolderText) &&
      !INLINE_CONTACT_CUT_RE.test(rawHolderText)
    ) {
      const multiParts = rawHolderText
        .split(/\s*(?:;|\s+\/\s+)\s*/u)
        .map((p) => words(p))
        .filter((p) => p !== '');
      if (multiParts.length > 1 && multiParts.every((p) => !/^\d/u.test(p))) {
        for (const part of multiParts) {
          emitHolder(unit, office, part, explicitTermEnd, explicitParty);
        }
        return;
      }
    }

    // Support comma-separated multi-member board lines (e.g. `Councilmen: Alice Sample, Bob Sample, Carol Sample`)
    // when in first-last order and every segment parses as a clean guarded person name (not a Jr./Sr. suffix).
    if (
      office.bodyName !== null &&
      entry.name_order === 'first_last' &&
      rawHolderText.includes(',') &&
      !/\bTerm\s+of\b/iu.test(rawHolderText) &&
      !INLINE_CONTACT_CUT_RE.test(rawHolderText)
    ) {
      const commaParts = rawHolderText
        .split(/,(?!\s*(?:Jr\.?|Sr\.?|II|III|IV|V)\b)/iu)
        .map((p) => words(p))
        .filter((p) => p !== '');
      if (
        commaParts.length >= 2 &&
        commaParts.every((part) => {
          const f = extractHolderLineFields(part, {
            state: entry.state,
            unitKind: unit.kind,
            nameOrder: 'first_last',
          });
          return (
            f.nameText.split(' ').length >= 2 &&
            cleanHolder(f.nameText) !== null &&
            !isPlaceOrJurisdictionName(f.nameText, placeNames)
          );
        })
      ) {
        for (const part of commaParts) {
          emitHolder(unit, office, part, explicitTermEnd, explicitParty);
        }
        return;
      }
    }

    const termEndDay = unit.kind !== 'county' ? (entry.term_end_day?.[unit.kind] ?? null) : null;
    const fields = extractHolderLineFields(rawHolderText, {
      state: entry.state,
      unitKind: unit.kind,
      termEndDay,
      nameOrder: entry.name_order,
    });
    const termEnd = explicitTermEnd ?? fields.termEnd ?? pendingTermEnd;
    const party = explicitParty ?? fields.party;
    if (fields.selection === 'appointed') return;
    if (
      /\b(?:deputy|never\s+sworn|not\s+sworn|declined|did\s+not\s+(?:qualify|respond)|resigned|deceased|no\s+winner|vacancy|vacant)\b/iu.test(
        rawHolderText,
      )
    ) {
      return;
    }

    if (termEnd !== null) {
      const keepTerm =
        entry.state === 'MI' && unit.kind === 'school_district'
          ? !isTermEndBeyondReaderFloor(termEnd, readOn)
          : isTermCurrentForElection(termEnd, entry.last_election_date, readOn);
      if (!keepTerm) {
        expiredTermRows += 1;
        return;
      }
    }

    if (
      oldEditionMode &&
      !isSeatNotVotedSinceEdition({
        editionDate,
        lastElectionDate: entry.last_election_date,
        termEnd,
        readOn,
        state: entry.state,
        unitKind: unit.kind,
      })
    ) {
      expiredTermRows += 1;
      return;
    }

    const holder = parseGuardedHolder(fields.nameText, placeNames, diagnosticsMut);
    if (holder === null) {
      if (
        fields.nameText !== '' &&
        !/^(?:vacant|open|none|tbd|n\/a|unfilled)$/iu.test(fields.nameText)
      ) {
        unreadLines.push(`${unit.name} | ${office.officeTitle} | ${fields.nameText}`);
      }
      return;
    }

    if (mnCityHoldActive && unit.kind === 'city') {
      heldTurnoverRows += 1;
      return;
    }

    const rowTermEndIso =
      termEnd !== null
        ? normalizeTermEndIso(termEnd, { state: entry.state, unitKind: unit.kind, termEndDay })
        : null;
    if (
      entry.state === 'IL' &&
      isHeldByIlMunicipalTurnover({
        unitKind: unit.kind,
        termEnd,
        readOn,
        turnoverHoldOn,
        editionDate,
      })
    ) {
      heldTurnoverRows += 1;
      return;
    }
    const rowSurvivesTurnover =
      turnoverHoldOn !== null &&
      rowTermEndIso !== null &&
      (entry.state === 'IL'
        ? rowTermEndIso > IL_MUNICIPAL_MAY_HANDOVER_CUTOFF
        : rowTermEndIso > turnoverHoldOn);
    const isMiJan1SchoolHold = entry.state === 'MI' && turnoverHoldOn === '2027-01-01';
    const subjectToTurnoverHold = isMiJan1SchoolHold
      ? unit.kind === 'school_district'
      : MUNICIPAL_TURNOVER_KINDS.has(unit.kind);
    if (
      entry.state !== 'IL' &&
      turnoverHoldActive &&
      subjectToTurnoverHold &&
      !rowSurvivesTurnover
    ) {
      heldTurnoverRows += 1;
      return;
    }

    const quoteParts = [
      unit.name,
      office.officeTitle,
      office.seat,
      holder.full,
      party,
      termEnd ? `term ends ${termEnd}` : null,
      isUndated ? formatUndatedProvenanceNote(readOn) : null,
    ].filter((part): part is string => part !== null && part !== '');

    const built = directoryRow({
      directory: entry.directory,
      unit: {
        state: entry.state,
        name: unit.name,
        kind: unit.kind,
        county: entry.county,
      },
      officeTitle: office.officeTitle,
      bodyName: office.bodyName,
      seat: office.seat,
      holder,
      role: office.role,
      party,
      termEnd: entry.term_date_order === 'none' ? null : termEnd,
      selection: 'elected',
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn,
      asOf: editionDate,
    });
    if (!rowCarriesContact(built)) {
      if (entry.title_after_name) {
        const dedupKey = `${unit.kind}|${unit.name.toLowerCase()}|${office.officeTitle.toLowerCase()}|${(office.seat ?? '').toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seenTitleAfterNameKeys.has(dedupKey)) return;
        seenTitleAfterNameKeys.add(dedupKey);
      }
      rows.push(built);
    }
  };

  const seenTitleAfterNameKeys = new Set<string>();

  for (let i = 0; i < lines.length; i++) {
    const line = words(lines[i] ?? '');
    if (line === '') continue;

    // Name-above-title directories (`title_after_name: true`): pair each name strictly with the
    // title on the line below it (or the second pipe-separated column in duplicated desktop tables),
    // and close the current body at every new heading so titles never bleed to the following person.
    if (entry.title_after_name) {
      if (
        /^[\u25B2\u25BC]|^press\s+the\s+enter\s+key|^\((?:this|\d{4})\s+information\s+is\s+provided\b/iu.test(
          line,
        )
      ) {
        continue;
      }
      const unitHeading = classifyUnitHeading(line, entry.skip_words);
      if (unitHeading !== null) {
        if (unitHeading.kind === 'skipped') {
          currentUnit = null;
        } else {
          currentUnit = { name: unitHeading.name, kind: unitHeading.unitKind };
        }
        currentOffice = null;
        pendingTermEnd = null;
        continue;
      }
      if (currentUnit === null) continue;
      if (line.includes('|')) {
        const pipeCells = line.split('|').map((c) => words(c));
        const nameCell = pipeCells[0] ?? '';
        const titleCell = pipeCells[1] ?? '';
        if (nameCell !== '' && titleCell !== '') {
          const cellOffice = classifyOfficeHeading(
            titleCell,
            currentUnit.kind,
            entry.skip_words,
            entry.state,
          );
          if (cellOffice?.kind === 'elected') {
            emitHolder(currentUnit, cellOffice, nameCell);
          }
        }
        continue;
      }
      if (
        /^(?:board\s+of\s+directors|commissioner'?s\s+court|click\s+the\s+link|all\s+members|each\s+board\s+member|\(this\s+information|\(\d{4}\s+information)/iu.test(
          line,
        ) ||
        /^(?:\d{4}(?:\s+\w+)*|\d{1,5}\s+|p\.?o\.?\s*box|\(\d{3}\)|\d{3}[-.]\d{3}|\S+@\S+|https?:\/\/|www\.)/iu.test(
          line,
        )
      ) {
        continue;
      }
      const selfOffice = classifyOfficeHeading(
        line,
        currentUnit.kind,
        entry.skip_words,
        entry.state,
      );
      if (selfOffice !== null) {
        continue;
      }
      if (i + 1 < lines.length) {
        const nextLine = words(lines[i + 1] ?? '');
        const nextUnit = classifyUnitHeading(nextLine, entry.skip_words);
        if (nextUnit === null && nextLine !== '') {
          const nextOffice = classifyOfficeHeading(
            nextLine,
            currentUnit.kind,
            entry.skip_words,
            entry.state,
          );
          if (nextOffice?.kind === 'elected') {
            emitHolder(currentUnit, nextOffice, line);
            i += 1;
            continue;
          }
          if (nextOffice?.kind === 'closed') {
            i += 1;
            continue;
          }
        }
      }
      continue;
    }

    // Tabular rows with pipe or tab-separated columns (including HTML tables inside block/inline pages such as Otsego).
    if (
      (entry.shape === 'table' ||
        entry.shape === 'voter_report' ||
        ((entry.shape === 'block' || entry.shape === 'inline') && entry.format === 'html')) &&
      /\t|\|/u.test(line)
    ) {
      const cells = line.split(/\t|\|/u).map((c) => words(c));
      // Standard tall-table header row (`Office | Name | Term | Website` or `Township | Office | Name | ...`): skip.
      if (
        cells.some((c) => /^(?:office|title|position|role)$/iu.test(c)) &&
        cells.some((c) => /^(?:name|official|officer|incumbent|member)$/iu.test(c))
      ) {
        matrixColumns = null;
        continue;
      }
      // Detect wide matrix table header (`Township | Chair | Supervisor | Supervisor | Clerk | Treasurer`).
      if (
        entry.shape === 'table' &&
        cells.length >= 3 &&
        /^(?:township|town|municipality|local\s+unit|unit|jurisdiction|place|city|city\/township|township\/city)$/iu.test(
          cells[0] ?? '',
        )
      ) {
        const parsedCols = cells.map((cell, idx) =>
          idx === 0
            ? null
            : classifyOfficeHeading(cell, defaultTabularKind, entry.skip_words, entry.state),
        );
        const electedColCount = parsedCols.filter((c) => c?.kind === 'elected').length;
        if (electedColCount >= 2) {
          matrixColumns = parsedCols;
          tableColMap = null;
          continue;
        }
      }

      // Detect column-header rows (Jefferson `First | Middle | Last | Party | Begins | Expires | Length | Office`,
      // Fulton `Municipality | Title | Name | Party | Term | Term Up`, Clinton, Warren, Onondaga).
      const detectedHeader = detectTabularHeaderMap(cells);
      if (detectedHeader !== null) {
        tableColMap = detectedHeader;
        matrixColumns = null;
        continue;
      }

      // Emit one-place-per-row matrix table entries (e.g. Pennington MN township table).
      if (entry.shape === 'table' && matrixColumns !== null && cells.length >= 2) {
        const maybeUnit = classifyUnitHeading(cells[0] ?? '', entry.skip_words);
        const matrixUnit =
          maybeUnit?.kind === 'unit'
            ? { name: maybeUnit.name, kind: maybeUnit.unitKind }
            : maybeUnit === null
              ? resolveBareCensusUnit(cells[0] ?? '')
              : null;
        if (matrixUnit !== null) {
          currentUnit = matrixUnit;
          for (let colIdx = 1; colIdx < Math.min(cells.length, matrixColumns.length); colIdx++) {
            const colOffice = matrixColumns[colIdx];
            const holderCell = cells[colIdx] ?? '';
            if (colOffice?.kind === 'elected' && holderCell !== '') {
              emitHolder(matrixUnit, colOffice, holderCell);
            }
          }
          continue;
        }
      }

      // Header-mapped structured table row (Jefferson, Fulton, Clinton, Warren, Onondaga):
      // drops all PII columns at read time and maps exact First/Middle/Last/Party/Expires/Office cells.
      if (tableColMap !== null && cells.length >= 3) {
        const hm = tableColMap;
        const unitRaw = hm.unitCol >= 0 ? (cells[hm.unitCol] ?? '') : '';
        const officeRaw = hm.officeCol >= 0 ? (cells[hm.officeCol] ?? '') : '';
        const partyRaw = hm.partyCol >= 0 ? (cells[hm.partyCol] ?? '') : '';
        const endRaw = hm.termEndCol >= 0 ? (cells[hm.termEndCol] ?? '') : '';
        const lengthOrTermRaw = hm.termLengthCol >= 0 ? (cells[hm.termLengthCol] ?? '') : '';

        const holderRaw =
          hm.firstCol >= 0 && hm.lastCol >= 0
            ? words(
                [
                  cells[hm.firstCol] ?? '',
                  hm.middleCol >= 0 ? (cells[hm.middleCol] ?? '') : '',
                  cells[hm.lastCol] ?? '',
                ].join(' '),
              )
            : hm.nameCol >= 0
              ? (cells[hm.nameCol] ?? '')
              : '';

        let resolvedUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null =
          currentUnit;
        let resolvedOffice: ClassifiedOffice | null = null;

        if (unitRaw !== '') {
          const maybeUnit = classifyUnitHeading(unitRaw, entry.skip_words);
          if (maybeUnit?.kind === 'skipped') {
            currentUnit = null;
            currentOffice = null;
            continue;
          }
          if (maybeUnit?.kind === 'unit') {
            resolvedUnit = { name: maybeUnit.name, kind: maybeUnit.unitKind };
            currentUnit = resolvedUnit;
          } else {
            const bare = resolveBareCensusUnit(unitRaw);
            if (bare !== null) {
              resolvedUnit = bare;
              currentUnit = bare;
            }
          }
        }

        if (officeRaw !== '') {
          const embedded = splitTableUnitOfficeCell(officeRaw);
          if (embedded !== null) {
            resolvedUnit = embedded.unit;
            currentUnit = embedded.unit;
            resolvedOffice = embedded.office;
          } else if (resolvedUnit !== null) {
            resolvedOffice = classifyOfficeHeading(
              officeRaw,
              resolvedUnit.kind,
              entry.skip_words,
              entry.state,
            );
          }
        }

        if (resolvedUnit !== null && resolvedOffice !== null) {
          if (resolvedOffice.kind === 'closed') {
            currentOffice = null;
            continue;
          }
          currentOffice = resolvedOffice;
          const termEndDay =
            resolvedUnit.kind !== 'county'
              ? (entry.term_end_day?.[resolvedUnit.kind] ?? null)
              : null;
          const parsedEnd =
            (endRaw !== ''
              ? parseCountyTermEnd(endRaw, {
                  state: entry.state,
                  unitKind: resolvedUnit.kind,
                  termEndDay,
                })
              : null) ??
            (lengthOrTermRaw !== '' && !TERM_LENGTH_CELL_RE.test(lengthOrTermRaw)
              ? parseCountyTermEnd(lengthOrTermRaw, {
                  state: entry.state,
                  unitKind: resolvedUnit.kind,
                  termEndDay,
                })
              : null);
          const parsedParty = partyRaw !== '' ? normalizeParty(partyRaw) : null;
          if (holderRaw !== '' && !isPurePiiCell(holderRaw)) {
            emitHolder(resolvedUnit, resolvedOffice, holderRaw, parsedEnd, parsedParty);
          }
          continue;
        }
      }

      // Handle table rows where the place sits inside the office cell (e.g. `Town of Wilna - Councilperson | Jane Doe | 2027`,
      // `Town of Amherst Supervisor | Jane Doe | 2027-12-31`).
      if (cells.length >= 2) {
        const embeddedCell = splitTableUnitOfficeCell(cells[0] ?? '');
        if (embeddedCell !== null) {
          currentUnit = embeddedCell.unit;
          if (embeddedCell.office.kind === 'closed') {
            currentOffice = null;
            continue;
          }
          currentOffice = embeddedCell.office;
          const flex = extractFlexibleTableRowFields(cells.slice(1), embeddedCell.unit.kind);
          if (flex.holderText !== '') {
            emitHolder(
              embeddedCell.unit,
              embeddedCell.office,
              flex.holderText,
              flex.termEnd,
              flex.party,
            );
          }
          continue;
        }
      }

      // Handle continuation rows in tabular PDFs/HTML where unit is omitted on subsequent lines
      // (`Office | Name | ...`, Clinton `Office | 4 yr. | 12/31/2027 | Name | R`, Tioga `Office | 4 yrs | 2027 | Name`).
      if (cells.length >= 2 && currentUnit !== null) {
        const firstOffice = classifyOfficeHeading(
          cells[0] ?? '',
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        if (firstOffice?.kind === 'closed') {
          currentOffice = null;
          continue;
        }
        if (firstOffice?.kind === 'elected') {
          const officeWithSeat =
            firstOffice.seat === null && headingDefaultSeat !== null
              ? { ...firstOffice, seat: headingDefaultSeat }
              : firstOffice;
          currentOffice = officeWithSeat;
          const flex = extractFlexibleTableRowFields(cells.slice(1), currentUnit.kind);
          if (flex.holderText !== '') {
            emitHolder(currentUnit, officeWithSeat, flex.holderText, flex.termEnd, flex.party);
          }
          continue;
        }
      }

      if (cells.length >= 3) {
        const maybeUnit = classifyUnitHeading(cells[0] ?? '', entry.skip_words);
        if (maybeUnit?.kind === 'skipped') {
          currentUnit = null;
          currentOffice = null;
          continue;
        }
        if (maybeUnit?.kind === 'unit') {
          currentUnit = { name: maybeUnit.name, kind: maybeUnit.unitKind };
        } else if ((cells[0] ?? '') !== '') {
          const censusMatch = resolveBareCensusUnit(cells[0] ?? '');
          if (censusMatch !== null) {
            currentUnit = censusMatch;
          }
        }
        const unit = currentUnit;
        if (unit !== null) {
          const officeCell = cells[1] ?? '';
          const officeClass = classifyOfficeHeading(
            officeCell,
            unit.kind,
            entry.skip_words,
            entry.state,
          );
          if (officeClass?.kind === 'closed') {
            currentOffice = null;
            continue;
          }
          if (officeClass?.kind === 'elected') {
            currentOffice = officeClass;
            const flex = extractFlexibleTableRowFields(cells.slice(2), unit.kind);
            if (flex.holderText !== '') {
              emitHolder(unit, officeClass, flex.holderText, flex.termEnd, flex.party);
            }
            continue;
          }
        }
      }
    }

    // Single-line voter-report rows (Oneida `LAST, FIRST PARTY PLACE OFFICE start end` & Onondaga
    // single-line records with voter numbers and home addresses stripped before parsing).
    if (entry.shape === 'voter_report' && tryParseSingleLineVoterReport(line)) {
      continue;
    }

    // Staff-cards shape (`name` line above `title` line, OR Lewis card triplets:
    // `Name` / `Category: <Office>` / `<Town/Village> | <Party>`).
    if (entry.shape === 'staff_cards' && i + 1 < lines.length) {
      const nextRaw = words(lines[i + 1] ?? '');
      const nextStripped = words(
        nextRaw.replace(/^(?:category|office|title|position)\s*:\s*/iu, ''),
      );
      if (i + 2 < lines.length) {
        const thirdRaw = words(lines[i + 2] ?? '');
        const thirdParts = thirdRaw.split(/\s*\|\s*/u).map((p) => words(p));
        const unitToken = words(
          (thirdParts[0] ?? '').replace(
            /^(?:town|village|city|municipality|jurisdiction)\s*:\s*/iu,
            '',
          ),
        );
        const partyToken = words((thirdParts[1] ?? '').replace(/^party\s*:\s*/iu, ''));
        const cardUnitClass = classifyUnitHeading(unitToken, entry.skip_words);
        const cardUnit =
          cardUnitClass?.kind === 'unit'
            ? { name: cardUnitClass.name, kind: cardUnitClass.unitKind }
            : cardUnitClass === null
              ? resolveBareCensusUnit(unitToken)
              : null;
        if (cardUnit !== null) {
          const cardOffice = classifyOfficeHeading(
            nextStripped,
            cardUnit.kind,
            entry.skip_words,
            entry.state,
          );
          if (cardOffice?.kind === 'elected') {
            const nameUnitCheck = classifyUnitHeading(line, entry.skip_words);
            const nameOfficeCheck = classifyOfficeHeading(
              line,
              cardUnit.kind,
              entry.skip_words,
              entry.state,
            );
            if (nameUnitCheck === null && nameOfficeCheck === null) {
              emitHolder(
                cardUnit,
                cardOffice,
                line,
                null,
                partyToken !== '' ? normalizeParty(partyToken) : null,
              );
              i += 2;
              continue;
            }
          } else if (cardOffice?.kind === 'closed') {
            currentOffice = null;
            i += 2;
            continue;
          }
        }
      }

      if (currentUnit !== null) {
        const nextOffice = classifyOfficeHeading(
          nextStripped,
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        if (nextOffice?.kind === 'elected') {
          const unitCheck = classifyUnitHeading(line, entry.skip_words);
          const officeCheck = classifyOfficeHeading(
            line,
            currentUnit.kind,
            entry.skip_words,
            entry.state,
          );
          if (unitCheck === null && officeCheck === null) {
            emitHolder(currentUnit, nextOffice, line);
            i += 1;
            continue;
          }
        } else if (nextOffice?.kind === 'closed') {
          currentOffice = null;
          i += 1;
          continue;
        }
      }
    }

    // Track broad section headings (e.g. `City Offices`, `Special Districts`, `School Districts`)
    // so bare city headings such as `Alameda` or `Berkeley` under `City Offices` open city units.
    if (/^(?:city|municipal)\s+offices?$/iu.test(line)) {
      sectionKindHint = 'city';
      currentUnit = null;
      headingDefaultSeat = null;
      currentOffice = null;
      pendingTermEnd = null;
      continue;
    }
    if (/^special\s+districts?(?:\s+offices?)?$/iu.test(line)) {
      sectionKindHint = 'special_district';
      currentUnit = null;
      headingDefaultSeat = null;
      currentOffice = null;
      pendingTermEnd = null;
      continue;
    }
    if (/^(?:school\s+districts?|education(?:\s+offices?)?|schools?)$/iu.test(line)) {
      sectionKindHint = 'school_district';
      currentUnit = null;
      headingDefaultSeat = null;
      currentOffice = null;
      pendingTermEnd = null;
      continue;
    }

    // Under a `City Offices` section heading, preserve full bare city names (including names
    // ending in `City` such as `Union City`) before generic municipal suffix stripping.
    if (
      sectionKindHint === 'city' &&
      allowedKinds.has('city') &&
      !line.includes('|') &&
      !line.includes('\t') &&
      !SKIP_SECTION_RE.test(line) &&
      !SCHOOL_DISTRICT_RE.test(line) &&
      !SPECIAL_DISTRICT_RE.test(line) &&
      !/^(?:charter\s+)?(?:city|town|village|borough|township)\s+of\b/iu.test(line) &&
      /^[A-Z][A-Za-z .'-]{1,45}$/u.test(line) &&
      !/^(?:office|name|term|website|title|position|district|city\s+offices?)$/iu.test(line) &&
      classifyOfficeHeading(line, 'city', entry.skip_words, entry.state) === null
    ) {
      currentUnit = { name: normalizeCase(line), kind: 'city' };
      headingDefaultSeat = null;
      currentOffice = null;
      pendingTermEnd = null;
      continue;
    }

    // Check unit heading first.
    const unitHeading = classifyUnitHeading(line, entry.skip_words);
    if (unitHeading !== null) {
      if (unitHeading.kind === 'skipped') {
        // Top-level non-local sections (Federal/State/County/Judicial) exit the current unit;
        // office-level closing headings inside a municipality (e.g. Assessor, Deputy, Planning Board)
        // close only the active office so subsequent elected offices in the same town still parse.
        if (currentUnit === null || SKIP_SECTION_RE.test(line)) {
          currentUnit = null;
          headingDefaultSeat = null;
          sectionKindHint = null;
        }
        currentOffice = null;
        pendingTermEnd = null;
      } else {
        currentUnit = { name: unitHeading.name, kind: unitHeading.unitKind };
        const subMatch = HEADING_SUBDIVISION_SUFFIX_RE.exec(line);
        headingDefaultSeat = subMatch?.[1] !== undefined ? words(subMatch[1]) : null;
        currentOffice = null;
        pendingTermEnd = null;
      }
      continue;
    }

    if (currentUnit === null) continue;

    // Skip standalone office-hours lines (e.g. Cattaraugus town clerks with hours printed between
    // title and name) without closing the active elected office.
    if (OFFICE_HOURS_LINE_RE.test(line)) {
      continue;
    }

    const unitTermEndDay =
      currentUnit.kind !== 'county' ? (entry.term_end_day?.[currentUnit.kind] ?? null) : null;

    // Handle `before_name` term-end lines standing above an office or name (e.g. San Juan WA).
    if (
      entry.term_date_order === 'before_name' &&
      /^(?:term\s+(?:ends?|exp(?:ires?)?\.?)|next\s+election|expires?|term)\s*:?\s*(?:\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|20\d{2})/iu.test(
        line,
      )
    ) {
      pendingTermEnd = parseCountyTermEnd(line, {
        state: entry.state,
        unitKind: currentUnit.kind,
        termEndDay: unitTermEndDay,
      });
      continue;
    }

    // Handle standalone term-end line following (or preceding, e.g. Cowlitz WA) a holder in `after_name` block layout.
    if (
      entry.term_date_order === 'after_name' &&
      /^(?:term\s+(?:ends?|ending|exp(?:ires?)?\.?)|expires?|exp\.?|term)\s*:?\s*(?:[A-Za-z]+\s+\d{1,2},?\s+20\d{2}|[A-Za-z]+\s+20\d{2}|\d{1,2}\/\d{1,2}\/20\d{2}|\d{1,2}\/20\d{2}|20\d{2}-\d{2}-\d{2}|20\d{2}\s*[-–—]\s*20\d{2}|20\d{2})$/iu.test(
        line,
      )
    ) {
      const term = parseCountyTermEnd(line, {
        state: entry.state,
        unitKind: currentUnit.kind,
        termEndDay: unitTermEndDay,
      });
      const last = rows.at(-1);
      if (
        term !== null &&
        last !== undefined &&
        last.unit.name === currentUnit.name &&
        last.termEnd === null
      ) {
        if (!isTermCurrentForElection(term, entry.last_election_date, readOn)) {
          rows.pop();
          expiredTermRows += 1;
        } else {
          rows[rows.length - 1] = {
            ...last,
            termEnd: term,
            quote: words(`${last.quote} | term ends ${term}`),
          };
        }
      } else if (term !== null) {
        pendingTermEnd = term;
      }
      continue;
    }

    // Inline `Office ..... Name`, `Office . . . . Name`, or `Office --- Name` leader lines.
    const inlineDots = /^(.{2,70}?)\s*(?:[-–—]{2,}|(?:\s*[.…·_]){3,})\s*[:\-–—]?\s*(.+)$/u.exec(
      line,
    );
    if (inlineDots?.[1] !== undefined && inlineDots[2] !== undefined) {
      const left = words(inlineDots[1]);
      const right = words(inlineDots[2]);
      const officeClass = classifyOfficeHeading(
        left,
        currentUnit.kind,
        entry.skip_words,
        entry.state,
      );
      if (officeClass !== null) {
        if (officeClass.kind === 'closed') {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        if (/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(right)) {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        currentOffice = officeClass;
        if (!OFFICE_HOURS_LINE_RE.test(right)) {
          emitHolder(currentUnit, officeClass, right);
        }
        pendingTermEnd = null;
        continue;
      }
    }

    // Inline `Office: Name` or `Office - Name` line (works across `inline`, `block`, `place_blocks`).
    const inlineColon = /^([^:]{2,70}):\s+(.+)$/u.exec(line);
    if (inlineColon?.[1] !== undefined && inlineColon[2] !== undefined) {
      const left = words(inlineColon[1]);
      const right = words(inlineColon[2]);
      const officeClass = classifyOfficeHeading(
        left,
        currentUnit.kind,
        entry.skip_words,
        entry.state,
      );
      if (officeClass !== null) {
        if (officeClass.kind === 'closed') {
          // Immediately close the active board section at every appointed/non-elected title heading!
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        // If the right-hand side explicitly marks `(Appointed)`, close the board and drop the row.
        if (/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(right)) {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        currentOffice = officeClass;
        if (!OFFICE_HOURS_LINE_RE.test(right)) {
          emitHolder(currentUnit, officeClass, right);
        }
        pendingTermEnd = null;
        continue;
      }
    }

    // Inline `Office - Name` (require ` - ` or ` – ` delimiter and an office on the left).
    const inlineDash = /^([A-Za-z][A-Za-z0-9 ./#&'-]{2,60}?)\s+[-–—]\s+(.+)$/u.exec(line);
    if (inlineDash?.[1] !== undefined && inlineDash[2] !== undefined) {
      const left = words(inlineDash[1]);
      const right = words(inlineDash[2]);
      const officeClass = classifyOfficeHeading(
        left,
        currentUnit.kind,
        entry.skip_words,
        entry.state,
      );
      if (officeClass !== null) {
        if (officeClass.kind === 'closed') {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        if (/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(right)) {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        // Only treat right as a holder if right is NOT itself a seat label (like `Board Member - Area 4`).
        const combinedOffice = classifyOfficeHeading(
          line,
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        if (
          combinedOffice?.kind === 'elected' &&
          combinedOffice.seat !== null &&
          extractSeatLabel(right) !== null &&
          words(right).toLowerCase() === combinedOffice.seat.toLowerCase()
        ) {
          currentOffice = combinedOffice;
          continue;
        }
        currentOffice = officeClass;
        emitHolder(currentUnit, officeClass, right);
        pendingTermEnd = null;
        continue;
      }
      // Shape B (`Name - Office` or `Name – Office`, e.g. Calumet WI).
      const rightOffice = classifyOfficeHeading(
        right,
        currentUnit.kind,
        entry.skip_words,
        entry.state,
      );
      if (rightOffice !== null) {
        if (rightOffice.kind === 'closed') {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        emitHolder(currentUnit, rightOffice, left);
        pendingTermEnd = null;
        continue;
      }
    }

    // Shape A (`Office, Name, Term of ...`, e.g. Putnam County NY) and Shape B (`Name, Office`).
    const inlineComma = /^([^,]{3,60}),\s+(.+)$/u.exec(line);
    if (inlineComma?.[1] !== undefined && inlineComma[2] !== undefined) {
      const left = words(inlineComma[1]);
      const right = words(inlineComma[2]);
      const leftOffice = classifyOfficeHeading(
        left,
        currentUnit.kind,
        entry.skip_words,
        entry.state,
      );
      if (leftOffice !== null) {
        if (leftOffice.kind === 'closed') {
          currentOffice = null;
          pendingTermEnd = null;
          continue;
        }
        const combinedOffice = classifyOfficeHeading(
          line,
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        const rightOffice = classifyOfficeHeading(
          right,
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        const rightIsSeatOrRole =
          (combinedOffice?.kind === 'elected' &&
            combinedOffice.seat !== null &&
            extractSeatLabel(right) !== null &&
            words(right).toLowerCase() === combinedOffice.seat.toLowerCase()) ||
          /^(?:president|vice\s+president|chair(?:man|woman|person)?|vice\s+chair|secretary|treasurer|at[- ]large|district|ward|seat|position|place|area|zone|precinct|division|subdistrict|region)\b/iu.test(
            right,
          );
        if (rightOffice === null && !rightIsSeatOrRole) {
          if (/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(right)) {
            currentOffice = null;
            pendingTermEnd = null;
            continue;
          }
          currentOffice = leftOffice;
          emitHolder(currentUnit, leftOffice, right);
          pendingTermEnd = null;
          continue;
        }
      } else {
        const rightOffice = classifyOfficeHeading(
          right,
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        if (rightOffice !== null) {
          if (rightOffice.kind === 'closed') {
            currentOffice = null;
            pendingTermEnd = null;
            continue;
          }
          emitHolder(currentUnit, rightOffice, left);
          pendingTermEnd = null;
          continue;
        }
      }
    }

    // Inline space-separated MN township abbreviation or role-before-name line
    // (e.g. Steele `CHM Alex Meadow 123 Main St 507-555-0100 2028`, Traverse `Sup. Bailey Brook`,
    // `Clerk Casey Ridge`, `Treas. Devin Valley`).
    if (currentUnit.kind === 'township' || currentUnit.kind === 'town') {
      const spacePrefixed =
        /^(CHM\.?|SUPV\.?|Supv\.?|Sup\.?|SUPER\.?|Super\.?|Chair(?:person|man|woman)?|CHAIR(?:PERSON|MAN|WOMAN)?|Supervisor(?:\s+[A-E1-5])?|SUPERVISOR(?:\s+[A-E1-5])?|Clerk\s*[-/]\s*Treasurer|CLERK\s*[-/]\s*TREASURER|Clerk|CLERK|TREAS\.?|Treas\.?|Treasurer|TREASURER)\s+([A-Z][A-Za-z.'-]+(?:\s+[A-Za-z.'-]+){1,3}\b.*)$/u.exec(
          line,
        );
      if (spacePrefixed?.[1] !== undefined && spacePrefixed[2] !== undefined) {
        const prefixOffice = classifyOfficeHeading(
          spacePrefixed[1],
          currentUnit.kind,
          entry.skip_words,
          entry.state,
        );
        if (prefixOffice?.kind === 'elected') {
          const rest = words(spacePrefixed[2]);
          if (!/\(\s*(?:appointed|appt\.?)\s*\)|\bappointed\b/iu.test(rest)) {
            currentOffice = prefixOffice;
            emitHolder(currentUnit, prefixOffice, rest);
            pendingTermEnd = null;
            continue;
          }
        }
      }
    }

    // Standalone office heading (closes previous board immediately!).
    const standaloneOffice = classifyOfficeHeading(
      line,
      currentUnit.kind,
      entry.skip_words,
      entry.state,
    );
    if (standaloneOffice !== null) {
      if (standaloneOffice.kind === 'closed') {
        currentOffice = null;
        pendingTermEnd = null;
      } else {
        currentOffice = standaloneOffice;
      }
      continue;
    }

    // Skip pure contact/mailing lines (including cut phone fragments) and table column headers
    // (including Marquette's "Term Expired" column header) below a name without closing the office.
    if (
      /^(?:\d{1,5}\s+|p\.?o\.?\s*box|r\.?d\.?\s*#?\d+|r\.?r\.?\s*#?\d+|\(\d{3}\)|\d{3}[-.]\d{0,4}|\S+@\S+|https?:\/\/|www\.|phone|fax|email|tel|address|meets|meeting|(?:office|position|title)\s+(?:name|member|official)\s+term\s+exp(?:ired|ires?)|term\s+exp(?:ired|ires?)$)/iu.test(
        line,
      )
    ) {
      continue;
    }

    // Holder line inside an active elected office section.
    if (currentOffice !== null) {
      emitHolder(currentUnit, currentOffice, line);
      pendingTermEnd = null;
    }
  }

  // Supplement silent/partial municipal lists via the Census-anchored block/column/dotted-title
  // reader (strictly excluding the 16 mixed-column / old-edition lists and broken-parser counties).
  if (!oldEditionMode && !BLOCK_HEADING_READER_EXCLUDED_DIRECTORIES.has(entry.directory)) {
    const countyMunicipalUnits: BlockExpectedUnit[] =
      units !== undefined && units.length > 0
        ? units
            .filter(
              (u) =>
                u.state === entry.state &&
                u.census_active &&
                unitBelongsToCounty(u, entry.county_geoid),
            )
            .map((u) => {
              const mapped = mapJurisdictionKind(u.kind);
              if (mapped === null) return null;
              return { source_key: u.source_key, name: u.name, kind: mapped };
            })
            .filter((u): u is BlockExpectedUnit => u !== null)
        : censusPlaces.map((p) => ({
            source_key: `place:${p.kind}:${normalizePlaceKey(p.name)}`,
            name: p.name,
            kind: p.kind,
          }));

    if (countyMunicipalUnits.length > 0) {
      const blockParsed = parseCensusAnchoredBlockDirectory({
        entry,
        lines,
        countyUnits: countyMunicipalUnits,
        placeNames,
        sourceUrl,
        readOn,
        editionDate,
        undated: isUndated,
      });
      const existingOfficeKeys = new Set(
        rows.flatMap((r) =>
          r.holder !== null && r.officeTitle !== null
            ? [
                `${normalizePlaceKey(r.unit.name)}|${r.unit.kind ?? ''}|${r.officeTitle.toLowerCase()}`,
              ]
            : [],
        ),
      );
      for (const bRow of blockParsed.rows) {
        if (bRow.holder === null || bRow.officeTitle === null || bRow.unit.kind === null) continue;
        if (mnCityHoldActive && bRow.unit.kind === 'city') {
          heldTurnoverRows += 1;
          continue;
        }
        if (
          entry.state === 'IL' &&
          isHeldByIlMunicipalTurnover({
            unitKind: bRow.unit.kind,
            termEnd: bRow.termEnd,
            readOn,
            turnoverHoldOn,
            editionDate,
          })
        ) {
          heldTurnoverRows += 1;
          continue;
        }
        if (
          entry.state !== 'IL' &&
          turnoverHoldActive &&
          MUNICIPAL_TURNOVER_KINDS.has(bRow.unit.kind)
        ) {
          heldTurnoverRows += 1;
          continue;
        }
        const officeKey = `${normalizePlaceKey(bRow.unit.name)}|${bRow.unit.kind}|${bRow.officeTitle.toLowerCase()}`;
        if (existingOfficeKeys.has(officeKey)) continue;
        rows.push(bRow);
      }
    }
  }

  // Supplement school/special-district and county district tables (Skagit, Stanislaus, Ventura,
  // Sacramento, Brazoria, and other multi-district directories) using county-scoped unit matching.
  if (
    units !== undefined &&
    units.length > 0 &&
    (DISTRICT_TABLE_READER_DIRECTORIES.has(entry.directory) ||
      entry.expected_kinds.includes('school_district') ||
      entry.expected_kinds.includes('special_district'))
  ) {
    const countyDistrictUnits = units.filter(
      (u) =>
        u.state === entry.state && u.census_active && unitBelongsToCounty(u, entry.county_geoid),
    );
    if (countyDistrictUnits.length > 0) {
      const districtParsed = parseDistrictTableDirectory({
        entry,
        lines,
        countyUnits: countyDistrictUnits,
        sourceUrl,
        readOn,
        editionDate,
        undated: isUndated,
      });
      expiredTermRows += districtParsed.expiredTermRows;
      const existingDistrictKeys = new Set(
        rows.flatMap((r) =>
          r.holder !== null && r.officeTitle !== null
            ? [
                `${normalizePlaceKey(r.unit.name)}|${r.unit.kind ?? ''}|${r.officeTitle.toLowerCase()}|${(r.seat ?? '').toLowerCase()}|${r.holder.full.toLowerCase()}`,
              ]
            : [],
        ),
      );
      for (const dRow of districtParsed.rows) {
        if (dRow.holder === null || dRow.officeTitle === null) continue;
        const dKey = `${normalizePlaceKey(dRow.unit.name)}|${dRow.unit.kind ?? ''}|${dRow.officeTitle.toLowerCase()}|${(dRow.seat ?? '').toLowerCase()}|${dRow.holder.full.toLowerCase()}`;
        if (existingDistrictKeys.has(dKey)) continue;
        existingDistrictKeys.add(dKey);
        rows.push(dRow);
      }
    }
  }

  const effectiveExpectedPlaces = censusPlaces.filter((p) => {
    if (entry.state === 'IL') {
      if (
        isHeldByIlMunicipalTurnover({
          unitKind: p.kind,
          termEnd: null,
          readOn,
          turnoverHoldOn,
          editionDate,
        })
      ) {
        return false;
      }
    } else if (
      turnoverHoldActive &&
      (entry.state === 'MI' && turnoverHoldOn === '2027-01-01'
        ? p.kind === 'school_district'
        : MUNICIPAL_TURNOVER_KINDS.has(p.kind))
    ) {
      return false;
    }
    if (mnCityHoldActive && p.kind === 'city') return false;
    return true;
  });

  const { missingPlacesInText, overSeatBodies } = evaluateCountyDirectoryGuards({
    state: entry.state,
    lines,
    rows,
    expectedPlaces: effectiveExpectedPlaces,
    seatLimits,
  });

  // Supplement Waukesha County directory school section only for Menomonee Falls when missed by
  // the generic loop, keeping the generic school rows intact.
  if (entry.directory === 'wi-waukesha-local-directory') {
    const hasMenomoneeFalls = rows.some(
      (r) => r.unit.kind === 'school_district' && /\bmenomonee\s+falls\b/iu.test(r.unit.name),
    );
    if (!hasMenomoneeFalls) {
      const schoolRows = parseWaukeshaSchoolSection({
        entry,
        lines,
        editionDate,
        sourceUrl,
        readOn,
      }).filter((r) => /\bmenomonee\s+falls\b/iu.test(r.unit.name));
      if (schoolRows.length > 0) {
        rows.push(...schoolRows);
      }
    }
  }

  // Parse county board supervisory districts (`CDM-03`) when configured, applying the >=80%
  // coverage guard independently so an early-stopped county board page never poisons municipal rows.
  let countyBoardDiag: CountyBoardParseDiagnostics | null = null;
  const countyBoardConfig = entry.county_board ?? null;
  if (countyBoardConfig !== null) {
    const boardParsed = parseCountyBoardDistricts({
      entry,
      lines,
      expectedDistricts: countyBoardConfig.expected_districts,
      termEnd: countyBoardConfig.term_end,
      editionDate,
      sourceUrl,
      readOn,
      placeNames,
      diagnosticsMut,
    });
    countyBoardDiag = boardParsed.diagnostics;
    if (boardParsed.diagnostics.accepted) {
      rows.push(...boardParsed.rows);
    }
  }

  // Parse New York Supreme Court judicial district benches when the county directory is an
  // authoritative district list and `supreme court` is not excluded by `skip_words`.
  let nySupremeCourtDiag: NySupremeCourtDiagnostics | null = null;
  const nySupremeSpec = NY_SUPREME_COURT_BY_DIRECTORY[entry.directory];
  const skipsSupremeCourt = entry.skip_words.some(
    (w) => w.trim().toLowerCase() === 'supreme court',
  );
  if (nySupremeSpec !== undefined && !skipsSupremeCourt) {
    const supremeParsed = parseNySupremeCourtJustices({
      directory: entry.directory,
      spec: nySupremeSpec,
      lines,
      sourceUrl,
      readOn,
    });
    nySupremeCourtDiag = supremeParsed.diagnostics;
    if (supremeParsed.diagnostics.accepted && supremeParsed.rows.length > 0) {
      rows.push(...supremeParsed.rows);
    }
  }

  const dropOverSeatOnly = options.dropOverSeatBodiesOnly !== false;
  let finalRows: readonly DirectoryRow[] = dropConflictingSingleSeatRows(rows, entry.state);
  if (dropOverSeatOnly && overSeatBodies.length > 0) {
    const blockedBodies = new Set<string>();
    const blockedTownBoards = new Set<string>();
    const blockedCityCouncils = new Set<string>();
    const blockedWholeUnits = new Set<string>();
    for (const alarm of overSeatBodies) {
      const unitKey = `${normalizePlaceKey(alarm.unitName)}|${alarm.unitKind ?? ''}`;
      const lowerTitle = alarm.officeTitle.toLowerCase();
      if (lowerTitle === 'town board') {
        blockedTownBoards.add(unitKey);
      } else if (lowerTitle === 'city council') {
        blockedCityCouncils.add(unitKey);
      } else if (lowerTitle === 'township') {
        blockedWholeUnits.add(unitKey);
      } else {
        blockedBodies.add(`${unitKey}|${lowerTitle}`);
      }
    }
    finalRows = finalRows.filter((row) => {
      if (row.holder === null || row.officeTitle === null) return true;
      const unitKey = `${normalizePlaceKey(row.unit.name)}|${row.unit.kind ?? ''}`;
      const lowerTitle = row.officeTitle.toLowerCase();
      if (blockedWholeUnits.has(unitKey)) return false;
      if (
        blockedTownBoards.has(unitKey) &&
        (lowerTitle === 'town board chair' ||
          lowerTitle === 'supervisor' ||
          row.bodyName === 'Town Board')
      ) {
        return false;
      }
      if (
        blockedCityCouncils.has(unitKey) &&
        (lowerTitle === 'mayor' ||
          lowerTitle === 'councilmember' ||
          lowerTitle === 'alderperson' ||
          row.bodyName === 'City Council')
      ) {
        return false;
      }
      return !blockedBodies.has(`${unitKey}|${lowerTitle}`);
    });
  }

  const refusedPreElectionEdition = oldEditionMode && finalRows.length === 0;
  const guardFailed =
    refusedPreElectionEdition ||
    (options.failOnMissingPlaces === true && missingPlacesInText.length > 0) ||
    (!dropOverSeatOnly && overSeatBodies.length > 0) ||
    (overSeatBodies.length > 0 && finalRows.length === 0);

  return {
    rows: guardFailed ? [] : finalRows,
    unreadLines: withoutContact(unreadLines),
    diagnostics: {
      editionDate,
      refusedPreElectionEdition,
      heldFutureEdition: false,
      turnoverHoldActive,
      heldTurnoverRows,
      expiredTermRows,
      refusedPlaceNames: diagnosticsMut.refusedPlaceNames,
      rejectedFirms: diagnosticsMut.rejectedFirms,
      missingPlacesInText,
      overSeatBodies,
      countyBoard: countyBoardDiag,
      ...(nySupremeCourtDiag !== null ? { nySupremeCourt: nySupremeCourtDiag } : {}),
      guardFailed,
    },
  };
}

// --- New York Supreme Court judicial district extraction ---

export type NySupremeCourtDistrictSpec = {
  readonly district: number;
  readonly ordinal: string;
  readonly templateKey: string;
  readonly officeTitle: string;
  readonly seatsInLaw: number;
};

const nySupremeTemplateKey = (jd: number): string => `supreme-court-jd-${String(jd)}`;

/**
 * Authoritative county Board of Elections directories that publish the full sitting bench of
 * their New York Supreme Court Judicial District (N.Y. Judiciary Law § 140-a).
 */
export const NY_SUPREME_COURT_BY_DIRECTORY: Readonly<Record<string, NySupremeCourtDistrictSpec>> = {
  'ny-clinton-local-directory': {
    district: 4,
    ordinal: 'Fourth',
    templateKey: nySupremeTemplateKey(4),
    officeTitle: 'Justice of the Supreme Court, Fourth Judicial District',
    seatsInLaw: 14,
  },
  'ny-oneida-local-directory': {
    district: 5,
    ordinal: 'Fifth',
    templateKey: nySupremeTemplateKey(5),
    officeTitle: 'Justice of the Supreme Court, Fifth Judicial District',
    seatsInLaw: 19,
  },
  'ny-tioga-local-directory': {
    district: 6,
    ordinal: 'Sixth',
    templateKey: nySupremeTemplateKey(6),
    officeTitle: 'Justice of the Supreme Court, Sixth Judicial District',
    seatsInLaw: 11,
  },
  'ny-monroe-local-directory': {
    district: 7,
    ordinal: 'Seventh',
    templateKey: nySupremeTemplateKey(7),
    officeTitle: 'Justice of the Supreme Court, Seventh Judicial District',
    seatsInLaw: 20,
  },
  'ny-erie-local-directory': {
    district: 8,
    ordinal: 'Eighth',
    templateKey: nySupremeTemplateKey(8),
    officeTitle: 'Justice of the Supreme Court, Eighth Judicial District',
    seatsInLaw: 28,
  },
};

const NY_SUPREME_HEADING_RE =
  /\b(?:(?:nys|new\s+york\s+state|state)\s+)?supreme\s+court(?:\s+justices?)?\b|\bjustices?\s+of\s+the\s+supreme\s+court\b/iu;

const NY_SUPREME_STOP_RE =
  /\b(?:appellate\s+division|court\s+of\s+appeals|county\s+court|county\s+judge|family\s+court|surrogate(?:'s)?(?:\s+court)?|district\s+attorney|sheriff|county\s+clerk|county\s+treasurer|county\s+legislat|board\s+of\s+supervisors|coroner|state\s+senat|member\s+of\s+assembly|assembly\s+district|u\.?s\.?\s+(?:senat|rep|congress)|representative\s+in\s+congress|town\s+of\s+|city\s+of\s+|village\s+of\s+|school\s+district|city\s+court|town\s+justice|village\s+justice)\b/iu;

const NY_SUPREME_STREET_RE =
  /\b(?:\d{1,5}\s+(?:[A-Za-z0-9.'-]+\s+){1,4}(?:st(?:reet)?|ave(?:nue)?|rd|road|blvd|boulevard|dr(?:ive)?|pl(?:aza)?|ln|lane|way|ct|court|pkwy|parkway|hwy|highway|sq(?:uare)?|cir(?:cle)?)\.?|p\.?\s*o\.?\s*box\b|\bny\s+\d{5}\b|\(\d{3}\)\s*\d{3}[-.\s]\d{4}\b|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}\b)/iu;

function extractNySupremeEndIso(raw: string): string | null {
  // Printed end dates already reflect mandatory age-70 retirement; never add 14 years to a start
  // year. When a line prints a start and end date/year pair, always take the final (end) date.
  const explicitEnd =
    /\b(?:term\s+ends?|expires?|exp\.?|ending)\s*[:.-]?\s*(?:(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})|(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])|(20[2-4]\d))\b/iu.exec(
      raw,
    );
  if (explicitEnd !== null) {
    if (
      explicitEnd[1] !== undefined &&
      explicitEnd[2] !== undefined &&
      explicitEnd[3] !== undefined
    ) {
      return `${explicitEnd[3]}-${explicitEnd[1].padStart(2, '0')}-${explicitEnd[2].padStart(2, '0')}`;
    }
    if (
      explicitEnd[4] !== undefined &&
      explicitEnd[5] !== undefined &&
      explicitEnd[6] !== undefined
    ) {
      return `${explicitEnd[4]}-${explicitEnd[5]}-${explicitEnd[6]}`;
    }
    if (explicitEnd[7] !== undefined) {
      return `${explicitEnd[7]}-12-31`;
    }
  }
  const mdyMatches = [...raw.matchAll(/\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/gu)];
  const lastMdy = mdyMatches[mdyMatches.length - 1];
  if (lastMdy?.[1] !== undefined && lastMdy[2] !== undefined && lastMdy[3] !== undefined) {
    return `${lastMdy[3]}-${lastMdy[1].padStart(2, '0')}-${lastMdy[2].padStart(2, '0')}`;
  }
  const isoMatches = [...raw.matchAll(/\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/gu)];
  const lastIso = isoMatches[isoMatches.length - 1];
  if (lastIso?.[1] !== undefined && lastIso[2] !== undefined && lastIso[3] !== undefined) {
    return `${lastIso[1]}-${lastIso[2]}-${lastIso[3]}`;
  }
  const span = /\b(20\d{2})\s*[-–—]\s*(20\d{2})\b/u.exec(raw);
  if (span?.[2] !== undefined) {
    return `${span[2]}-12-31`;
  }
  const years = [...raw.matchAll(/\b(20[2-4]\d)\b/gu)].map((m) => Number(m[1]));
  if (years.length > 0) {
    const endYear = years[years.length - 1];
    if (endYear !== undefined) return `${String(endYear)}-12-31`;
  }
  return null;
}

function cleanNySupremeName(raw: string): HolderName | null {
  const stripped = words(
    raw
      .replace(
        /,?\s*(?:\d{1,5}\s+(?:[A-Za-z0-9.'-]+\s+){1,4}(?:st(?:reet)?|ave(?:nue)?|rd|road|blvd|boulevard|dr(?:ive)?|pl(?:aza)?|ln|lane|way|ct|court|pkwy|parkway|hwy|highway|sq(?:uare)?|cir(?:cle)?)\.?|p\.?\s*o\.?\s*box\b|\(\d{3}\)\s*\d{3}[-.\s]\d{4}|\b\d{3}[-.\s]\d{3}[-.\s]\d{4}|\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b).*$/iu,
        '',
      )
      .replace(
        /\b(?:suite|ste\.?|room|rm\.?|floor|fl\.?|courthouse|office\s+building|chambers|tel\.?|phone|fax)\b.*$/iu,
        '',
      )
      .replace(/^(?:hon\.?|honorable|justice|judge|sup\.?\s*ct\.?\s*justice)\s+/iu, '')
      .replace(/\s*\([^)]*\)\s*/gu, ' ')
      .replace(/\b(?:term\s+ends?|expires?|exp\.?|elected|re-?elected)\b.*$/iu, '')
      .replace(/\b20\d{2}\b.*$/u, '')
      .replace(/\b\d{1,2}\/\d{1,2}\/\d{2,4}\b.*$/u, '')
      .replace(/\s*[-–—|:,]\s*$/u, ''),
  );
  if (stripped === '' || /\b(?:vacant|open|tbd|none|unfilled)\b/iu.test(stripped)) return null;
  // Handle "Last, First [Middle]" format common in voter-report exports.
  const commaParts = stripped.split(',').map((p) => words(p));
  let candidateText = stripped;
  if (
    commaParts.length === 2 &&
    commaParts[0] !== undefined &&
    commaParts[1] !== undefined &&
    commaParts[0] !== '' &&
    commaParts[1] !== '' &&
    !/^(?:Jr\.?|Sr\.?|II|III|IV|V)$/iu.test(commaParts[1])
  ) {
    candidateText = `${commaParts[1]} ${commaParts[0]}`;
  }
  return cleanHolder(candidateText);
}

/**
 * Extracts sitting New York Supreme Court Justices from one of the five county Board of Elections
 * directories covering Judicial Districts 4–8. Uses printed term end years directly (incorporating
 * mandatory age-70 retirement without computing 14-year terms), strips work addresses/phones, and
 * enforces the statutory seat-count ceiling (`N.Y. Judiciary Law § 140-a`).
 */
export function parseNySupremeCourtJustices(options: {
  readonly directory: string;
  readonly spec: NySupremeCourtDistrictSpec;
  readonly lines: readonly string[];
  readonly sourceUrl: string;
  readonly readOn: string;
}): {
  readonly rows: readonly DirectoryRow[];
  readonly diagnostics: NySupremeCourtDiagnostics;
} {
  const { directory, spec, lines, sourceUrl, readOn } = options;
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let inSection = false;

  const pushJustice = (nameText: string, metaText: string, partyText?: string): void => {
    const holder = cleanNySupremeName(nameText);
    if (holder === null) return;
    const key = holder.full.toLowerCase();
    if (seen.has(key)) return;
    const termEnd = extractNySupremeEndIso(metaText) ?? extractNySupremeEndIso(nameText);
    if (termEnd !== null && isTermEndBeyondReaderFloor(termEnd, readOn)) return;
    const party = partyText ? normalizeParty(partyText) : null;
    const quote = termEnd
      ? `${spec.officeTitle}: ${holder.full} (term ends ${termEnd.slice(0, 4)})`
      : `${spec.officeTitle}: ${holder.full}`;
    const row = directoryRow({
      directory,
      unit: { state: 'NY', name: 'New York', kind: null, county: null },
      officeTitle: spec.officeTitle,
      bodyName: 'New York State Supreme Court',
      holder,
      party,
      termEnd,
      selection: 'elected',
      sourceUrl,
      quote,
      readOn,
    });
    if (rowCarriesContact(row)) return;
    seen.add(key);
    rows.push(row);
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    // 1. Tabular/pipe inline row explicitly naming Supreme Court Justice.
    if (/[\t|]/u.test(rawLine) && NY_SUPREME_HEADING_RE.test(rawLine)) {
      if (/\b(?:appellate\s+division|court\s+of\s+appeals)\b/iu.test(rawLine)) continue;
      const cells = rawLine
        .split(/\t|\|/u)
        .map((c) => words(c))
        .filter((c) => c !== '');
      const officeIdx = cells.findIndex((c) => NY_SUPREME_HEADING_RE.test(c));
      if (officeIdx >= 0) {
        const restCells = cells.filter((_, idx) => idx !== officeIdx);
        const nameCell = restCells.find(
          (c) =>
            !NY_SUPREME_STREET_RE.test(c) &&
            !/^\d{1,2}\/\d{1,2}\/\d{2,4}$/u.test(c) &&
            !/^20\d{2}(?:\s*[-–—]\s*20\d{2})?$/u.test(c) &&
            !/^(?:R|D|C|REP|DEM|CON|IND|WFP|LIB)$/iu.test(c) &&
            cleanNySupremeName(c) !== null,
        );
        const partyCell = restCells.find((c) =>
          /^(?:R|D|C|REP|DEM|CON|IND|WFP|LIB|Republican|Democratic|Conservative)$/iu.test(c),
        );
        if (nameCell !== undefined) {
          pushJustice(nameCell, restCells.join(' '), partyCell);
          continue;
        }
      }
    }

    // 2. Section heading entering Supreme Court Justice list.
    if (NY_SUPREME_HEADING_RE.test(line)) {
      if (/\b(?:appellate\s+division|court\s+of\s+appeals)\b/iu.test(line)) {
        inSection = false;
        continue;
      }
      inSection = true;
      // Check if an inline justice sits after a colon or dash on the heading line itself.
      const inlineMatch =
        /supreme\s+court(?:\s+justices?)?(?:\s*[-–—:]\s*|\s+district\s+\d+\s*[-–—:]?\s*)(.+)$/iu.exec(
          line,
        );
      if (
        inlineMatch?.[1] &&
        !/^(?:justices?|district|judges?|\d+(?:st|nd|rd|th)?\s+judicial\s+district)$/iu.test(
          words(inlineMatch[1]),
        )
      ) {
        pushJustice(inlineMatch[1], line);
      }
      continue;
    }

    if (!inSection) continue;

    // 3. Stop section when another court, state/federal office, or municipality heading begins.
    if (NY_SUPREME_STOP_RE.test(line)) {
      inSection = false;
      continue;
    }

    // Skip pure address/contact continuation lines inside Oneida or handbook blocks.
    if (
      /^(?:address|phone|telephone|email|office|chambers|courthouse|term|party|name)\b/iu.test(
        line,
      ) ||
      /^\d{1,5}\s+/u.test(line)
    ) {
      continue;
    }

    const partyTag = /\((D|R|C|DEM|REP|CON|WFP|IND)\)/iu.exec(line)?.[1];
    pushJustice(line, line, partyTag);
  }

  const parsedCount = rows.length;
  const accepted = parsedCount > 0 && parsedCount <= spec.seatsInLaw;
  const countMismatchAlarm = parsedCount > 0 && parsedCount !== spec.seatsInLaw;
  return {
    rows: accepted ? rows : [],
    diagnostics: {
      district: spec.district,
      seatsInLaw: spec.seatsInLaw,
      parsedCount,
      accepted,
      countMismatchAlarm,
    },
  };
}

export type NySupremeFrozenHolder = {
  readonly fullName: string;
  readonly templateKey: string;
  readonly source: string;
};

export type NySupremeBenchReconciliation = {
  readonly templateKey: string;
  readonly accepted: boolean;
  readonly activeRows: readonly DirectoryRow[];
  readonly endedFrozenHolders: readonly NySupremeFrozenHolder[];
};

/**
 * Reconciles an accepted NY Supreme Court district bench parsed from a county directory against
 * prior holders from the frozen national court file. Because one county list holds the entire
 * sitting bench of its judicial district, any frozen-file holder not present on an accepted
 * district list is ended; when the county list is refused (for example over statutory seat count)
 * no prior holder is ended.
 */
export function reconcileNySupremeCourtBench(options: {
  readonly spec: NySupremeCourtDistrictSpec;
  readonly parsed: {
    readonly rows: readonly DirectoryRow[];
    readonly diagnostics: NySupremeCourtDiagnostics;
  };
  readonly frozenHolders: readonly NySupremeFrozenHolder[];
}): NySupremeBenchReconciliation {
  const { spec, parsed, frozenHolders } = options;
  if (!parsed.diagnostics.accepted || parsed.rows.length === 0) {
    return {
      templateKey: spec.templateKey,
      accepted: false,
      activeRows: [],
      endedFrozenHolders: [],
    };
  }
  const activeKeys = new Set(
    parsed.rows
      .map((r) => nameKey(r.holder?.first ?? null, r.holder?.last ?? null))
      .filter((k): k is string => k !== null),
  );
  const endedFrozenHolders = frozenHolders.filter((holder) => {
    if (holder.templateKey !== spec.templateKey) return false;
    const cleaned = cleanHolder(holder.fullName);
    const key =
      cleaned !== null
        ? nameKey(cleaned.first, cleaned.last)
        : (() => {
            const parts = holder.fullName.trim().split(/\s+/u).filter(Boolean);
            const first = parts[0];
            const last = parts[parts.length - 1];
            return parts.length >= 2 && first !== undefined && last !== undefined
              ? nameKey(first, last)
              : null;
          })();
    if (key === null) return false;
    return !activeKeys.has(key);
  });
  return {
    templateKey: spec.templateKey,
    accepted: true,
    activeRows: parsed.rows,
    endedFrozenHolders,
  };
}

// --- Body-by-body edition comparison (`CDR-10`) ---

/** Stable body key for edition-by-edition comparison (`CDR-10`). */
export function countyDirectoryBodyKey(row: DirectoryRow): string {
  return [
    row.unit.state,
    (row.unit.county ?? '').toLowerCase(),
    row.unit.kind ?? '',
    normalizePlaceKey(row.unit.name),
    (row.bodyName ?? row.officeTitle ?? '').toLowerCase(),
  ].join('|');
}

/**
 * Compares previous and current county directory editions body by body so a missing or collapsed
 * single board is retained on its own and flagged rather than hidden behind other boards.
 */
export function compareCountyDirectoryEditions(
  previousRows: readonly DirectoryRow[],
  currentRows: readonly DirectoryRow[],
): BodyEditionComparison<DirectoryRow> {
  return compareDirectoryEditionsByBody(previousRows, currentRows, countyDirectoryBodyKey);
}

// --- Certified election winner overlay on county directory editions ---

export type CertifiedWinnerOverlay = {
  readonly directory: string;
  readonly unit: {
    readonly state: string;
    readonly name: string;
    readonly kind: DirectoryUnitKind;
    readonly county: string | null;
  };
  readonly officeTitle: string;
  readonly bodyName?: string | null;
  readonly seat?: string | null;
  readonly holder: HolderName;
  readonly party?: string | null;
  /** Certified election date (`YYYY-MM-DD`, e.g. `2025-11-04` or `2026-11-03`). */
  readonly electionDate: string;
  /** First day of the certified winner's term (`YYYY-MM-DD`, e.g. `2026-01-01` or `2027-01-01`). */
  readonly termStart: string;
  readonly termEnd?: string | null;
  /** Optional known seat count for multi-seat boards when the directory omits term end dates. */
  readonly maxSeats?: number | null;
  readonly sourceUrl: string;
  readonly quote: string;
  readonly readOn: string;
};

export type OverlayCertifiedWinnersResult = {
  readonly rows: readonly DirectoryRow[];
  readonly replacedDirectoryRows: number;
  readonly confirmedDirectoryRows: number;
  readonly addedWinnerRows: number;
  readonly deferredFutureWinners: number;
};

const MULTI_SEAT_OVERLAY_OFFICES: ReadonlySet<string> = new Set([
  'councilmember',
  'alderperson',
  'trustee',
  'board member',
  'school director',
  'director',
  'commissioner',
  'town justice',
  'village justice',
]);

function normalizeOverlayPersonKey(holder: HolderName): string {
  const first = (holder.first ?? '').toLowerCase().trim();
  const last = (holder.last ?? '').toLowerCase().trim();
  if (first !== '' && last !== '') return `${first}|${last}`;
  return holder.full.toLowerCase().trim();
}

function overlayOfficeGroupKey(
  unit: { readonly state: string; readonly name: string; readonly kind: DirectoryUnitKind | null },
  officeTitle: string | null,
  seat: string | null,
): string {
  const normOffice = (officeTitle ?? '').toLowerCase().trim();
  const seatKey = MULTI_SEAT_OVERLAY_OFFICES.has(normOffice)
    ? (seat ?? '').toLowerCase().trim()
    : (seat ?? '').toLowerCase().trim();
  return [
    unit.state.toUpperCase(),
    unit.kind ?? '',
    normalizePlaceKey(unit.name),
    normOffice,
    seatKey,
  ].join('|');
}

function directoryRowAsOfIso(asOf: string | null): string | null {
  if (asOf === null) return null;
  return normalizeTermEndIso(asOf) ?? asOf;
}

function winnerToDirectoryRow(winner: CertifiedWinnerOverlay): DirectoryRow {
  return directoryRow({
    directory: winner.directory,
    unit: {
      state: winner.unit.state,
      name: winner.unit.name,
      kind: winner.unit.kind,
      county: winner.unit.county,
    },
    officeTitle: winner.officeTitle,
    bodyName: winner.bodyName ?? null,
    seat: winner.seat ?? null,
    holder: winner.holder,
    party: winner.party ?? null,
    termStart: winner.termStart,
    termEnd: winner.termEnd ?? null,
    selection: 'elected',
    sourceUrl: winner.sourceUrl,
    quote: winner.quote,
    readOn: winner.readOn,
    asOf: winner.electionDate,
  });
}

/**
 * Lays certified 2025/2026 election winners over a parsed county directory edition seat by seat so
 * a stale pre-election or undated directory holder never overwrites a newer certified winner, while
 * continuing uncontested seats stay intact and future winners wait until `termStart <= readOn`.
 */
export function overlayCertifiedWinners(
  directoryRows: readonly DirectoryRow[],
  winners: readonly CertifiedWinnerOverlay[],
  readOn: string,
): OverlayCertifiedWinnersResult {
  const activeWinners: CertifiedWinnerOverlay[] = [];
  let deferredFutureWinners = 0;

  for (const winner of winners) {
    if (winner.termStart > readOn) {
      deferredFutureWinners += 1;
      continue;
    }
    const candidate = winnerToDirectoryRow(winner);
    if (rowCarriesContact(candidate)) continue;
    activeWinners.push(winner);
  }

  if (activeWinners.length === 0) {
    return {
      rows: directoryRows,
      replacedDirectoryRows: 0,
      confirmedDirectoryRows: 0,
      addedWinnerRows: 0,
      deferredFutureWinners,
    };
  }

  // Group active winners by (state, kind, unit, office, seat), newest election first.
  const winnersByGroup = new Map<string, CertifiedWinnerOverlay[]>();
  for (const winner of activeWinners) {
    const key = overlayOfficeGroupKey(winner.unit, winner.officeTitle, winner.seat ?? null);
    const list = winnersByGroup.get(key) ?? [];
    list.push(winner);
    winnersByGroup.set(key, list);
  }
  for (const list of winnersByGroup.values()) {
    list.sort((a, b) => {
      if (a.electionDate !== b.electionDate) return b.electionDate.localeCompare(a.electionDate);
      return b.termStart.localeCompare(a.termStart);
    });
  }

  // Group directory rows by the same key while preserving original ordering for untouched seats.
  const dirByGroup = new Map<string, DirectoryRow[]>();
  const orderedGroups: string[] = [];
  for (const row of directoryRows) {
    const key = overlayOfficeGroupKey(row.unit, row.officeTitle, row.seat);
    if (!dirByGroup.has(key)) orderedGroups.push(key);
    const list = dirByGroup.get(key) ?? [];
    list.push(row);
    dirByGroup.set(key, list);
  }
  for (const key of winnersByGroup.keys()) {
    if (!dirByGroup.has(key)) orderedGroups.push(key);
  }

  const merged: DirectoryRow[] = [];
  let replacedDirectoryRows = 0;
  let confirmedDirectoryRows = 0;
  let addedWinnerRows = 0;

  for (const key of orderedGroups) {
    const dirRows = dirByGroup.get(key) ?? [];
    const groupWinners = winnersByGroup.get(key) ?? [];

    if (groupWinners.length === 0) {
      merged.push(...dirRows);
      continue;
    }

    const firstWinner = groupWinners[0];
    if (firstWinner === undefined) {
      merged.push(...dirRows);
      continue;
    }
    const normOffice = firstWinner.officeTitle.toLowerCase().trim();
    const isMultiSeat =
      MULTI_SEAT_OVERLAY_OFFICES.has(normOffice) &&
      (firstWinner.seat === undefined || firstWinner.seat === null);

    if (!isMultiSeat) {
      // Single-seat office: newest active certified winner takes the seat over any stale directory row.
      const winnerRow = winnerToDirectoryRow(firstWinner);
      const winnerPersonKey = normalizeOverlayPersonKey(firstWinner.holder);
      const matchedExisting = dirRows.some(
        (r) => r.holder !== null && normalizeOverlayPersonKey(r.holder) === winnerPersonKey,
      );
      if (dirRows.length === 0) {
        addedWinnerRows += 1;
      } else if (matchedExisting) {
        confirmedDirectoryRows += 1;
        replacedDirectoryRows += Math.max(0, dirRows.length - 1);
      } else {
        replacedDirectoryRows += dirRows.length;
      }
      merged.push(winnerRow);
      continue;
    }

    // Multi-seat board/court: keep newest certified winners first (deduped by person), then keep
    // continuing directory holders whose terms remain current and fit within maxSeats (when known).
    const emittedPeople = new Set<string>();
    const groupOut: DirectoryRow[] = [];
    let maxSeats: number | null = null;
    for (const w of groupWinners) {
      if (w.maxSeats !== undefined && w.maxSeats !== null && w.maxSeats > 0) {
        maxSeats = maxSeats === null ? w.maxSeats : Math.max(maxSeats, w.maxSeats);
      }
    }

    const newestWinnerElection = firstWinner.electionDate;
    const newestWinnerTermStart = firstWinner.termStart;

    for (const w of groupWinners) {
      const personKey = normalizeOverlayPersonKey(w.holder);
      if (emittedPeople.has(personKey)) continue;
      emittedPeople.add(personKey);
      const existedInDir = dirRows.some(
        (r) => r.holder !== null && normalizeOverlayPersonKey(r.holder) === personKey,
      );
      if (existedInDir) confirmedDirectoryRows += 1;
      else addedWinnerRows += 1;
      groupOut.push(winnerToDirectoryRow(w));
    }

    for (const row of dirRows) {
      if (row.holder === null) continue;
      const personKey = normalizeOverlayPersonKey(row.holder);
      if (emittedPeople.has(personKey)) continue;

      const rowTermEndIso = row.termEnd !== null ? normalizeTermEndIso(row.termEnd) : null;
      const rowEndedBeforeWinner = rowTermEndIso !== null && rowTermEndIso < newestWinnerTermStart;
      if (rowEndedBeforeWinner) {
        replacedDirectoryRows += 1;
        continue;
      }

      // If maxSeats is known and already filled by certified winners + continuing holders, drop
      // stale undated or pre-election directory rows so defeated holders never cause over-seat bloat.
      const rowAsOf = directoryRowAsOfIso(row.asOf);
      const isPreElectionOrUndated = rowAsOf === null || rowAsOf < newestWinnerElection;
      if (maxSeats !== null && groupOut.length >= maxSeats && isPreElectionOrUndated) {
        replacedDirectoryRows += 1;
        continue;
      }

      emittedPeople.add(personKey);
      groupOut.push(row);
    }

    merged.push(...groupOut);
  }

  return {
    rows: merged,
    replacedDirectoryRows,
    confirmedDirectoryRows,
    addedWinnerRows,
    deferredFutureWinners,
  };
}

// --- HTML & PDF line extraction ---

/** Extracts ordered text lines from HTML while keeping table rows pipe-delimited. */
export function extractHtmlLines(html: string): string[] {
  const $ = load(html);
  $(
    'script, style, noscript, nav, footer, header, [role="navigation"], .nav, .navbar, .menu, .breadcrumb, .breadcrumbs, .sidebar, .mega-menu',
  ).remove();
  $('br').replaceWith('\n');
  const lines: string[] = [];

  const pushText = (raw: string) => {
    for (const part of raw.split(/\r?\n/u)) {
      const clean = words(part);
      if (clean !== '') lines.push(clean);
    }
  };

  const BLOCK_CHILD_SELECTOR = 'h1, h2, h3, h4, h5, h6, p, li, ul, ol, dl, dt, dd, tr, table, div';

  const extractOwnInlineText = (el: Parameters<typeof $>[0]): string => {
    const clone = $(el).clone();
    clone.children(BLOCK_CHILD_SELECTOR).remove();
    clone.find('ul, ol, table, nav, footer, header, form, button, script, style').remove();
    return clone.text();
  };

  $('h1, h2, h3, h4, h5, h6, p, li, tr, dt, dd, div').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'tr') {
      const allCells = $(el)
        .children('th, td')
        .toArray()
        .map((c) =>
          $(c)
            .text()
            .split(/\r?\n/u)
            .map((p) => words(p))
            .filter((p) => p !== ''),
        );
      const nonEmptyCells = allCells.filter((parts) => parts.length > 0);
      if (
        nonEmptyCells.length === 2 &&
        (nonEmptyCells[0]?.length ?? 0) === 1 &&
        (nonEmptyCells[1]?.length ?? 0) > 1
      ) {
        const label = nonEmptyCells[0]?.[0] ?? '';
        for (const item of nonEmptyCells[1] ?? []) {
          lines.push(`${label} | ${item}`);
        }
      } else if (nonEmptyCells.length >= 2) {
        const cells = allCells.map((parts) => words(parts.join(' ')));
        lines.push(cells.join(' | '));
      } else if (nonEmptyCells.length === 1 && nonEmptyCells[0] !== undefined) {
        for (const part of nonEmptyCells[0]) {
          lines.push(part);
        }
      }
      return;
    }
    if (
      tag === 'div' &&
      $(el).children('h1, h2, h3, h4, h5, h6, p, li, tr, table, div, ul, ol').length > 0
    ) {
      pushText(extractOwnInlineText(el));
      return;
    }
    if (tag === 'li' && $(el).children('ul, ol, table').length > 0) {
      const ownRaw = extractOwnInlineText(el);
      const ownClean = words(ownRaw);
      // Guard against dropdown navigation menus (`<li><a href="...">Menu</a><ul><li><a>...</a></li></ul></li>`).
      const directLinks = $(el).children('a');
      const nestedLinks = $(el).children('ul, ol').find('a');
      const isPureNavLink =
        directLinks.length === 1 &&
        nestedLinks.length >= 2 &&
        words(directLinks.first().text()) === ownClean;
      if (!isPureNavLink) {
        pushText(ownRaw);
      }
      return;
    }
    pushText($(el).text());
  });

  return lines;
}

/** Finds the horizontal split point separating a two-column PDF page, or null when single-column. */
function findTwoColumnGutterX(page: readonly PdfLine[]): number | null {
  const items = page.flatMap((row) => row);
  if (items.length < 2) return null;

  const hasWidths = items.some((it) => it.width > 0);
  const minX = Math.min(...items.map((it) => it.x));
  const maxRight = Math.max(...items.map((it) => it.x + Math.max(it.width, 0)));
  const span = maxRight - minX;
  if (span < 220) return null;

  const midX = (minX + maxRight) / 2;
  const bandLow = minX + span * 0.28;
  const bandHigh = minX + span * 0.72;

  if (!hasWidths) {
    const distinctXs = [...new Set(items.map((it) => it.x))].sort((a, b) => a - b);
    let bestCut = midX;
    let bestGap = -1;
    for (let i = 0; i < distinctXs.length - 1; i++) {
      const a = distinctXs[i] ?? 0;
      const b = distinctXs[i + 1] ?? 0;
      const candidate = (a + b) / 2;
      if (candidate < bandLow || candidate > bandHigh) continue;
      const gap = b - a;
      if (
        gap > bestGap ||
        (gap === bestGap && Math.abs(candidate - midX) < Math.abs(bestCut - midX))
      ) {
        bestGap = gap;
        bestCut = candidate;
      }
    }
    const hasLeft = items.some((it) => it.x < bestCut);
    const hasRight = items.some((it) => it.x >= bestCut);
    return hasLeft && hasRight ? bestCut : null;
  }

  const intervals = items
    .map((it) => ({ left: it.x, right: it.x + Math.max(it.width, 1) }))
    .filter((iv) => iv.right - iv.left < span * 0.65);

  if (intervals.length < 2) return null;

  const candidates = new Set<number>([midX]);
  const rightEdges = intervals.map((iv) => iv.right).sort((a, b) => a - b);
  const leftEdges = intervals.map((iv) => iv.left).sort((a, b) => a - b);
  for (const r of rightEdges) {
    const nextLeft = leftEdges.find((l) => l >= r);
    const pt = nextLeft !== undefined ? (r + nextLeft) / 2 : r + 1;
    if (pt >= bandLow && pt <= bandHigh) candidates.add(pt);
  }

  let bestCut: number | null = null;
  let bestCrossings = Number.POSITIVE_INFINITY;
  let bestClearance = -1;
  let bestDist = Number.POSITIVE_INFINITY;

  for (const cut of candidates) {
    let crossings = 0;
    let nearestLeft = Number.NEGATIVE_INFINITY;
    let nearestRight = Number.POSITIVE_INFINITY;
    for (const iv of intervals) {
      if (iv.left < cut && iv.right > cut) {
        crossings += 1;
      } else if (iv.right <= cut && iv.right > nearestLeft) {
        nearestLeft = iv.right;
      } else if (iv.left >= cut && iv.left < nearestRight) {
        nearestRight = iv.left;
      }
    }
    if (!Number.isFinite(nearestLeft) || !Number.isFinite(nearestRight)) continue;
    const clearance = nearestRight - nearestLeft;
    const dist = Math.abs(cut - midX);
    const better =
      crossings < bestCrossings ||
      (crossings === bestCrossings && clearance > bestClearance) ||
      (crossings === bestCrossings && clearance === bestClearance && dist < bestDist);
    if (better) {
      bestCut = cut;
      bestCrossings = crossings;
      bestClearance = clearance;
      bestDist = dist;
    }
  }

  return bestCut;
}

function formatPdfRowText(row: PdfLine, tabular: boolean): string {
  const sorted = [...row].sort((a, b) => a.x - b.x);
  if (!tabular || sorted.length <= 1) {
    return words(sorted.map((it) => it.str).join(' '));
  }
  const cells: string[] = [];
  let current = '';
  let prevEnd = 0;
  let prevX = 0;
  let prevHasWidth = false;

  for (const it of sorted) {
    const token = words(it.str);
    if (token === '') continue;
    if (current === '') {
      current = token;
    } else {
      const gap = prevHasWidth ? it.x - prevEnd : it.x - prevX;
      const isNewColumn = prevHasWidth ? gap >= 14 : gap >= 45;
      if (isNewColumn) {
        cells.push(current);
        current = token;
      } else {
        current = `${current} ${token}`;
      }
    }
    prevX = it.x;
    const width = it.width;
    prevHasWidth = width > 0;
    prevEnd = it.x + Math.max(width, 0);
  }
  if (current !== '') cells.push(current);
  return cells.length >= 2 ? cells.join(' | ') : (cells[0] ?? '');
}

/** Extracts text lines from PDF pages, optionally splitting two-column pages or preserving tabular column separators. */
export function extractPdfTextLines(
  pages: readonly (readonly PdfLine[])[],
  columnSplit = false,
  tabular = false,
): string[] {
  const lines: string[] = [];
  for (const page of pages) {
    if (!columnSplit) {
      for (const row of page) {
        const text = formatPdfRowText(row, tabular);
        if (text !== '') lines.push(text);
      }
      continue;
    }

    const cutX = findTwoColumnGutterX(page);
    if (cutX === null) {
      for (const row of page) {
        const text = formatPdfRowText(row, tabular);
        if (text !== '') lines.push(text);
      }
      continue;
    }

    const headerLines: string[] = [];
    const leftLines: string[] = [];
    const rightLines: string[] = [];
    const footerLines: string[] = [];
    let seenColumnRow = false;

    for (const row of page) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const crossesGutter = sorted.some((it) => {
        const w = it.width;
        return w > 0 && it.x < cutX && it.x + w > cutX;
      });
      if (crossesGutter) {
        const full = words(sorted.map((it) => it.str).join(' '));
        if (full !== '') {
          if (!seenColumnRow) headerLines.push(full);
          else footerLines.push(full);
        }
        continue;
      }

      const left = words(
        sorted
          .filter((it) => it.x < cutX)
          .map((it) => it.str)
          .join(' '),
      );
      const right = words(
        sorted
          .filter((it) => it.x >= cutX)
          .map((it) => it.str)
          .join(' '),
      );
      if (left !== '' || right !== '') seenColumnRow = true;
      if (left !== '') leftLines.push(left);
      if (right !== '') rightLines.push(right);
    }
    lines.push(...headerLines, ...leftLines, ...rightLines, ...footerLines);
  }
  return lines;
}

/** Extracts text lines directly from raw PDF bytes using `pdfPageLines` and `extractPdfTextLines`. */
export async function extractPdfLinesFromBytes(
  bytes: Uint8Array,
  columnSplit = false,
  tabular = false,
): Promise<string[]> {
  const pages = await pdfPageLines(bytes);
  return extractPdfTextLines(pages, columnSplit, tabular);
}

const XLSX_CONTACT_HEADER_RE =
  /\b(?:address|street|mailing|zip|phone|tel|cell|fax|email|e-mail|voter\s*(?:id|no\.?|#|number)|city\/?state|state\/?zip|home\s*city)\b/iu;

const XLSX_DATE_HEADER_RE = /\b(?:term|expir|end|thru|through|date|begin|start)\b/iu;

type SheetColumnMap = {
  readonly dropCols: ReadonlySet<number>;
  readonly dateCols: ReadonlySet<number>;
  readonly unitCol: number;
  readonly officeCol: number;
  readonly nameCol: number;
  readonly firstNameCol: number;
  readonly middleNameCol: number;
  readonly lastNameCol: number;
  readonly partyCol: number;
  readonly termCol: number;
  readonly appointedCol: number;
  readonly matchedHeaders: number;
};

function buildSheetColumnMap(headers: readonly string[]): SheetColumnMap {
  const dropCols = new Set<number>();
  const dateCols = new Set<number>();
  let unitCol = -1;
  let officeCol = -1;
  let nameCol = -1;
  let firstNameCol = -1;
  let middleNameCol = -1;
  let lastNameCol = -1;
  let partyCol = -1;
  let termCol = -1;
  let fallbackTermCol = -1;
  let appointedCol = -1;
  let matchedHeaders = 0;

  headers.forEach((rawHeader, idx) => {
    const header = words(rawHeader).toLowerCase();
    if (XLSX_CONTACT_HEADER_RE.test(header)) {
      dropCols.add(idx);
      matchedHeaders += 1;
      return;
    }
    if (XLSX_DATE_HEADER_RE.test(header)) {
      dateCols.add(idx);
      if (/\b(?:expir|end|thru|through|term\s*up)\b/iu.test(header)) {
        if (termCol < 0) termCol = idx;
      } else if (!/\b(?:begin|start|from)\b/iu.test(header)) {
        if (fallbackTermCol < 0) fallbackTermCol = idx;
      }
      matchedHeaders += 1;
    }
    if (
      unitCol < 0 &&
      /^(?:township|town|city|municipality|city\/?township|township\/?city|city\/town\/village|town\/village\/city|jurisdiction|unit|entity|place|local\s+unit|district)$/iu.test(
        header,
      )
    ) {
      unitCol = idx;
      matchedHeaders += 1;
    } else if (
      officeCol < 0 &&
      /^(?:office|title|position|role|office\s+title|elected\s+office)$/iu.test(header)
    ) {
      officeCol = idx;
      matchedHeaders += 1;
    } else if (firstNameCol < 0 && /^(?:first\s*name|fname|first)$/iu.test(header)) {
      firstNameCol = idx;
      matchedHeaders += 1;
    } else if (
      middleNameCol < 0 &&
      /^(?:middle\s*(?:name|initial)|m\.?i\.?|middle)$/iu.test(header)
    ) {
      middleNameCol = idx;
      matchedHeaders += 1;
    } else if (lastNameCol < 0 && /^(?:last\s*name|lname|last|surname)$/iu.test(header)) {
      lastNameCol = idx;
      matchedHeaders += 1;
    } else if (
      nameCol < 0 &&
      /^(?:name|full\s*name|official|officer|incumbent|member|holder|office\s*holder)$/iu.test(
        header,
      )
    ) {
      nameCol = idx;
      matchedHeaders += 1;
    } else if (partyCol < 0 && /^(?:party|pol\.?\s*party|affiliation)$/iu.test(header)) {
      partyCol = idx;
      matchedHeaders += 1;
    } else if (
      appointedCol < 0 &&
      /\b(?:appointed|appt|elected\s*\/\s*appointed|selection|status)\b/iu.test(header)
    ) {
      appointedCol = idx;
      matchedHeaders += 1;
    }
  });

  return {
    dropCols,
    dateCols,
    unitCol,
    officeCol,
    nameCol,
    firstNameCol,
    middleNameCol,
    lastNameCol,
    partyCol,
    termCol: termCol >= 0 ? termCol : fallbackTermCol,
    appointedCol,
    matchedHeaders,
  };
}

function formatStructuredSheetRow(cells: readonly string[], colMap: SheetColumnMap): string | null {
  const isAppointedRow =
    colMap.appointedCol >= 0 &&
    /\b(?:yes|true|appointed|appt\.?)\b/iu.test(cells[colMap.appointedCol] ?? '');

  if (
    colMap.unitCol >= 0 &&
    colMap.officeCol >= 0 &&
    (colMap.nameCol >= 0 || (colMap.firstNameCol >= 0 && colMap.lastNameCol >= 0))
  ) {
    const unit = words(cells[colMap.unitCol] ?? '');
    const office = words(cells[colMap.officeCol] ?? '');
    const holder =
      colMap.firstNameCol >= 0 && colMap.lastNameCol >= 0
        ? words(
            [
              cells[colMap.firstNameCol] ?? '',
              colMap.middleNameCol >= 0 ? (cells[colMap.middleNameCol] ?? '') : '',
              cells[colMap.lastNameCol] ?? '',
            ].join(' '),
          )
        : words(cells[colMap.nameCol] ?? '');
    if (unit === '' && office === '' && holder === '') return null;
    if (isAppointedRow) return null;
    const term = colMap.termCol >= 0 ? words(cells[colMap.termCol] ?? '') : '';
    const party = colMap.partyCol >= 0 ? words(cells[colMap.partyCol] ?? '') : '';
    const out = [unit, office, holder];
    if (term !== '') out.push(term);
    if (party !== '') out.push(party);
    return out.join(' | ');
  }

  // Handle sheets where place + office sit together in one column (e.g. Erie `Office | First | Last | Party | Term Expires`).
  if (
    colMap.unitCol < 0 &&
    colMap.officeCol >= 0 &&
    (colMap.nameCol >= 0 || (colMap.firstNameCol >= 0 && colMap.lastNameCol >= 0))
  ) {
    const office = words(cells[colMap.officeCol] ?? '');
    const holder =
      colMap.firstNameCol >= 0 && colMap.lastNameCol >= 0
        ? words(
            [
              cells[colMap.firstNameCol] ?? '',
              colMap.middleNameCol >= 0 ? (cells[colMap.middleNameCol] ?? '') : '',
              cells[colMap.lastNameCol] ?? '',
            ].join(' '),
          )
        : words(cells[colMap.nameCol] ?? '');
    if (office === '' && holder === '') return null;
    if (isAppointedRow) return null;
    const term = colMap.termCol >= 0 ? words(cells[colMap.termCol] ?? '') : '';
    const party = colMap.partyCol >= 0 ? words(cells[colMap.partyCol] ?? '') : '';
    const out = [office, holder];
    if (term !== '') out.push(term);
    if (party !== '') out.push(party);
    return out.join(' | ');
  }

  const kept: string[] = [];
  for (let idx = 0; idx < cells.length; idx++) {
    if (colMap.dropCols.has(idx)) continue;
    if (colMap.firstNameCol >= 0 && colMap.lastNameCol >= 0) {
      if (idx === colMap.firstNameCol) {
        kept.push(
          words(
            [
              cells[colMap.firstNameCol] ?? '',
              colMap.middleNameCol >= 0 ? (cells[colMap.middleNameCol] ?? '') : '',
              cells[colMap.lastNameCol] ?? '',
            ].join(' '),
          ),
        );
        continue;
      }
      if (idx === colMap.middleNameCol || idx === colMap.lastNameCol) continue;
    }
    if (idx === colMap.appointedCol) {
      if (isAppointedRow) return null;
      continue;
    }
    kept.push(words(cells[idx] ?? ''));
  }
  while (kept.length > 0 && kept.at(-1) === '') kept.pop();
  return kept.some((c) => c !== '') ? kept.join(' | ') : null;
}

/** Converts an Excel serial day number (1900 date system) into an ISO `YYYY-MM-DD` date. */
export function excelSerialToIso(serial: number): string | null {
  if (!Number.isFinite(serial) || !Number.isInteger(serial) || serial < 40000 || serial > 60000) {
    return null;
  }
  const epochMs = Date.UTC(1899, 11, 30);
  return new Date(epochMs + serial * 86_400_000).toISOString().slice(0, 10);
}

function isZipBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07)
  );
}

/**
 * Extracts pipe-delimited tabular lines from an XLSX workbook, stripping contact columns in
 * memory, merging split First/Middle/Last name columns, dropping appointed flags, and converting
 * Excel serial day numbers (numeric or stringified) to ISO dates.
 */
export async function extractXlsxLines(bytes: Uint8Array): Promise<string[]> {
  const lines: string[] = [];
  let currentSheet: string | null = null;
  let colMap: SheetColumnMap | null = null;
  let lastUnit = '';

  for await (const row of readXlsxSheets(Readable.from([Buffer.from(bytes)]), {})) {
    if (row.sheet !== currentSheet) {
      currentSheet = row.sheet;
      colMap = null;
      lastUnit = '';
    }
    const rawCells = row.values.map((v) => (v === null ? '' : words(String(v))));
    const nonEmptyCount = rawCells.filter((c) => c !== '').length;
    if (nonEmptyCount === 0) continue;

    if (colMap === null) {
      const candidate = buildSheetColumnMap(rawCells);
      // Skip single-cell title banner rows before the actual column header row.
      if (nonEmptyCount === 1 && candidate.matchedHeaders === 0) {
        continue;
      }
      colMap = candidate;
      continue;
    }

    const activeMap = colMap;
    const formattedCells = row.values.map((val, idx) => {
      if (val === null) return '';
      if (
        typeof val === 'number' &&
        (activeMap.dateCols.has(idx) || (val >= 43831 && val <= 55153))
      ) {
        return excelSerialToIso(val) ?? String(val);
      }
      const str = words(String(val));
      if (
        /^[45]\d{4}$/u.test(str) &&
        (activeMap.dateCols.has(idx) || (Number(str) >= 43831 && Number(str) <= 55153))
      ) {
        return excelSerialToIso(Number(str)) ?? str;
      }
      return str;
    });

    // Carry forward the township/unit name on continuation rows where the town stands only in its first row.
    // Never let parenthetical codes like `(MB)`, notes, or meeting-hall footer rows clobber `lastUnit`.
    if (activeMap.unitCol >= 0) {
      const cellUnit = words(formattedCells[activeMap.unitCol] ?? '');
      const hasRoleOrName =
        (activeMap.officeCol >= 0 && words(formattedCells[activeMap.officeCol] ?? '') !== '') ||
        (activeMap.nameCol >= 0 && words(formattedCells[activeMap.nameCol] ?? '') !== '') ||
        (activeMap.firstNameCol >= 0 && words(formattedCells[activeMap.firstNameCol] ?? '') !== '');
      const isNonUnitMarker =
        /^(?:upd\.?\b|\([^)]+\)$|note:|voting\b|bldg\b|to\s+zoning\b|["'])/iu.test(cellUnit);
      if (cellUnit !== '' && !isNonUnitMarker && hasRoleOrName) {
        lastUnit = cellUnit;
      } else if (lastUnit !== '' && (cellUnit === '' || isNonUnitMarker)) {
        formattedCells[activeMap.unitCol] = lastUnit;
      }
    }

    const line = formatStructuredSheetRow(formattedCells, activeMap);
    if (line !== null) lines.push(line);
  }
  return lines;
}

function parseCsvRows(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i++) {
    const ch = csvText[i] ?? '';
    if (inQuotes) {
      if (ch === '"' && csvText[i + 1] === '"') {
        cell += '"';
        i += 1;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cell += ch;
      }
      continue;
    }
    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(words(cell));
      cell = '';
    } else if (ch === '\r') {
      if (csvText[i + 1] === '\n') i += 1;
      row.push(words(cell));
      rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(words(cell));
      rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }
  if (cell !== '' || row.length > 0) {
    row.push(words(cell));
    rows.push(row);
  }
  return rows;
}

/**
 * Extracts pipe-delimited tabular lines from a CSV export, dropping contact/PII columns in memory,
 * merging split First/Last name columns, and excluding appointed rows.
 */
export function extractCsvLines(csvText: string): string[] {
  const rawRows = parseCsvRows(csvText).filter((r) => r.some((c) => c !== ''));
  if (rawRows.length === 0) return [];
  const headerIdx = rawRows.findIndex((r) =>
    r.some((c) => /^(?:township|city|unit|office|title|name|first\s*name)$/iu.test(words(c))),
  );
  const startIdx = headerIdx >= 0 ? headerIdx : 0;
  const colMap = buildSheetColumnMap(rawRows[startIdx] ?? []);
  const lines: string[] = [];
  for (let i = startIdx + 1; i < rawRows.length; i++) {
    const line = formatStructuredSheetRow(rawRows[i] ?? [], colMap);
    if (line !== null) lines.push(line);
  }
  return lines;
}

// --- Voter-system report parsers (OR DP-012(A) & CA OIMR011) ---

export type VoterReportParseDiagnostics = {
  readonly reportKind: 'or_dp012a' | 'ca_oimr011';
  readonly editionDate: string | null;
  readonly refusedPreElectionEdition: boolean;
  readonly positionsCount: number;
  readonly vacantPositions: number;
  readonly expiredTermRows: number;
  readonly futureTermStartRows: number;
  readonly skippedNonLocalRows: number;
  readonly droppedPiiTokens: number;
  readonly refusedPlaceNames: readonly string[];
  readonly rejectedFirms: readonly string[];
  readonly guardFailed: boolean;
};

export type VoterReportParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly diagnostics: VoterReportParseDiagnostics;
};

function flipLastFirstName(raw: string): string {
  const cleaned = words(raw);
  const comma = /^([^,]+),\s*(.+)$/u.exec(cleaned);
  if (!comma?.[1] || !comma[2]) return cleaned;
  const right = words(comma[2]);
  if (/^(?:Jr\.?|Sr\.?|II|III|IV|V|VI)$/iu.test(right)) return cleaned;
  return words(`${right} ${comma[1]}`);
}

function parseStrictIsoDate(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const text = words(raw);
  const iso = /\b(20\d{2})-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])\b/u.exec(text);
  if (iso?.[0] !== undefined && normalizeTermEndIso(iso[0]) !== null) return iso[0];
  const mdy = /\b(0?[1-9]|1[0-2])\/(0?[1-9]|[12]\d|3[01])\/(20\d{2})\b/u.exec(text);
  if (mdy?.[1] !== undefined && mdy[2] !== undefined && mdy[3] !== undefined) {
    const candidate = `${mdy[3]}-${mdy[1].padStart(2, '0')}-${mdy[2].padStart(2, '0')}`;
    if (normalizeTermEndIso(candidate) !== null) return candidate;
  }
  return null;
}

const VOTER_REPORT_PII_HEADER_RE =
  /\b(?:voter\s*(?:id|no\.?|#|number)|id\s*(?:no\.?|#)|address|mailing|residence|residential|street|city|state|zip|phone|tel|cell|fax|email|e-mail|contact)\b/iu;

const VOTER_REPORT_NON_LOCAL_RE =
  /\b(?:united\s+states\s+senat|u\.?s\.?\s+senat|u\.?s\.?\s+rep|representative\s+in\s+congress|congressional|governor|lieutenant\s+governor|secretary\s+of\s+state|state\s+controller|state\s+treasurer|attorney\s+general|insurance\s+commissioner|board\s+of\s+equalization|superintendent\s+of\s+public\s+instruction|state\s+senat|state\s+assembly|member\s+of\s+the\s+state\s+assembly|state\s+representative|court\s+of\s+appeal|appeals?\s+justice|supreme\s+court|superior\s+court|circuit\s+court|district\s+court|municipal\s+advisory\s+council|\bmac\b|central\s+committee|precinct\s+committee)\b/iu;

type XBand = { readonly min: number; readonly max: number };

type DetectedColumnLayout = {
  readonly name: XBand | null;
  readonly startDate: XBand | null;
  readonly endDate: XBand | null;
  readonly status: XBand | null;
  readonly method: XBand | null;
  readonly piiBands: readonly XBand[];
};

function detectVoterReportColumns(page: readonly PdfLine[]): DetectedColumnLayout | null {
  for (const row of page) {
    const sorted = [...row].sort((a, b) => a.x - b.x);
    const hasNameHeader = sorted.some((it) =>
      /^(?:name|incumbent|member(?:\s+name)?|official)$/iu.test(words(it.str)),
    );
    if (!hasNameHeader) continue;

    type HeaderAnchor = {
      readonly role: 'name' | 'startDate' | 'endDate' | 'status' | 'method' | 'pii' | 'other';
      readonly x: number;
    };
    const anchors: HeaderAnchor[] = [];
    for (const it of sorted) {
      const label = words(it.str);
      if (label === '') continue;
      let role: HeaderAnchor['role'] = 'other';
      if (/^(?:name|incumbent|member(?:\s+name)?|official)$/iu.test(label)) {
        role = 'name';
      } else if (VOTER_REPORT_PII_HEADER_RE.test(label)) {
        role = 'pii';
      } else if (
        /^(?:end\s+date|term\s+end|term\s+exp(?:ires?)?|exp(?:ir(?:es?|ation))?|to\s+date|ends?)$/iu.test(
          label,
        )
      ) {
        role = 'endDate';
      } else if (
        /^(?:start\s+date|term\s+start|date|elected\s+date|from\s+date|begins?|term\s+began|appt\.?\s*\/?\s*elec\.?\s*date)$/iu.test(
          label,
        )
      ) {
        role = 'startDate';
      } else if (/^(?:status|active)$/iu.test(label)) {
        role = 'status';
      } else if (
        /^(?:assignment|method|how\s+seated|type|seated|elected\/appointed)$/iu.test(label)
      ) {
        role = 'method';
      }
      anchors.push({ role, x: it.x });
    }

    if (anchors.length < 2) continue;

    let name: XBand | null = null;
    let startDate: XBand | null = null;
    let endDate: XBand | null = null;
    let status: XBand | null = null;
    let method: XBand | null = null;
    const piiBands: XBand[] = [];

    for (let idx = 0; idx < anchors.length; idx++) {
      const anchor = anchors[idx];
      if (anchor === undefined) continue;
      const next = anchors[idx + 1];
      const band: XBand = {
        min: anchor.x - 6,
        max: next !== undefined ? next.x - 6 : Number.POSITIVE_INFINITY,
      };
      if (anchor.role === 'name' && name === null) name = band;
      else if (anchor.role === 'startDate' && startDate === null) startDate = band;
      else if (anchor.role === 'endDate' && endDate === null) endDate = band;
      else if (anchor.role === 'status' && status === null) status = band;
      else if (anchor.role === 'method' && method === null) method = band;
      else if (anchor.role === 'pii') piiBands.push(band);
    }

    if (name !== null) {
      return { name, startDate, endDate, status, method, piiBands };
    }
  }
  return null;
}

function readBandText(row: PdfLine, band: XBand | null): string {
  if (band === null) return '';
  return words(
    [...row]
      .filter((it) => it.x >= band.min && it.x < band.max)
      .sort((a, b) => a.x - b.x)
      .map((it) => it.str)
      .join(' '),
  );
}

function splitEmbeddedUnitAndOffice(
  raw: string,
  skipWords: readonly string[],
): {
  readonly unit: { readonly name: string; readonly kind: DirectoryUnitKind };
  readonly officeText: string;
} | null {
  const commaIdx = raw.indexOf(',');
  if (commaIdx <= 0) return null;
  const left = words(raw.slice(0, commaIdx));
  const right = words(raw.slice(commaIdx + 1));
  if (left === '' || right === '') return null;
  const maybeUnit = classifyUnitHeading(left, skipWords);
  if (maybeUnit?.kind !== 'unit') return null;
  const maybeOffice = classifyOfficeHeading(right, maybeUnit.unitKind, skipWords);
  if (maybeOffice === null) return null;
  return {
    unit: { name: maybeUnit.name, kind: maybeUnit.unitKind },
    officeText: right,
  };
}

function looksLikePiiCell(raw: string): boolean {
  const cleaned = words(raw);
  if (cleaned === '') return false;
  return (
    /^\d{5,12}$/u.test(cleaned) ||
    /^(?:p\.?o\.?\s*box|\d{1,5}\s+[A-Za-z])/iu.test(cleaned) ||
    /\b\d{3}[-.)]\s*\d{3}[-.]\d{4}\b/u.test(cleaned) ||
    /@/u.test(cleaned) ||
    /\b[A-Z]{2}\s+\d{5}(?:-\d{4})?\b/u.test(cleaned)
  );
}

export type ParseVoterReportPagesOptions = {
  readonly entry: CountyLocalDirectoryEntry;
  readonly pages: readonly (readonly PdfLine[])[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly units?: readonly BJurisdiction[];
  readonly extraPlaceNames?: readonly string[];
};

export type ParseVoterReportLinesOptions = {
  readonly entry: CountyLocalDirectoryEntry;
  readonly lines: readonly string[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly units?: readonly BJurisdiction[];
  readonly extraPlaceNames?: readonly string[];
};

/**
 * Parses Oregon Centralized Voter Registration (OCVR) Report `DP-012(A)` Board Member Report PDFs
 * strictly by x-coordinate column bands:
 * - Drops Voter ID, Mailing/Home Address, City/State/ZIP, Phone, and Email columns at read time.
 * - Maps the printed date strictly to `termStart` (NEVER `termEnd`).
 * - Overrides the active unit whenever a position heading embeds a different local unit prefix
 *   (e.g. `City of Brookings, Mayor` after a fire district) so a mayor never lands on the wrong body.
 * - Tracks filled and vacant position counts.
 */
export function parseOrDp012aPages(options: ParseVoterReportPagesOptions): VoterReportParseResult {
  const { entry, pages, sourceUrl, readOn, units, extraPlaceNames } = options;
  const firstPageText = words((pages[0] ?? []).flatMap((row) => row.map((it) => it.str)).join(' '));
  const editionDate = resolveEditionDate(
    entry.edition_date,
    extractEditionDateFromText(firstPageText) ?? parseStrictIsoDate(firstPageText),
  );

  if (
    entry.last_election_date !== null &&
    editionDate !== null &&
    !isDirectoryEditionCurrent(editionDate, entry.last_election_date)
  ) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        reportKind: 'or_dp012a',
        editionDate,
        refusedPreElectionEdition: true,
        positionsCount: 0,
        vacantPositions: 0,
        expiredTermRows: 0,
        futureTermStartRows: 0,
        skippedNonLocalRows: 0,
        droppedPiiTokens: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        guardFailed: true,
      },
    };
  }

  const { placeNames } = buildCountyPlaceIndex(entry, units, extraPlaceNames);
  const diagMut = { refusedPlaceNames: [] as string[], rejectedFirms: [] as string[] };
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];

  let activeCols: DetectedColumnLayout | null = null;
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
  } | null = null;
  let currentPositionFilled = false;
  let positionsCount = 0;
  let vacantPositions = 0;
  let futureTermStartRows = 0;
  let skippedNonLocalRows = 0;
  let droppedPiiTokens = 0;

  const closeCurrentPosition = () => {
    if (currentUnit !== null && currentOffice !== null && !currentPositionFilled) {
      vacantPositions += 1;
    }
    currentPositionFilled = false;
  };

  for (const page of pages) {
    const detected = detectVoterReportColumns(page);
    if (detected !== null) activeCols = detected;

    for (const row of page) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const fullLine = words(sorted.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      // Skip report banner, column header, and page-footer lines.
      if (
        /^(?:DP-?012\(?A\)?|OCVR|Oregon\s+Centralized|Board\s+Member\s+Report|District\s+Position|Page\s+\d+|Run\s+Date|Report\s+Date|Total\s+Positions)/iu.test(
          fullLine,
        ) ||
        (/\bName\b/u.test(fullLine) && VOTER_REPORT_PII_HEADER_RE.test(fullLine))
      ) {
        continue;
      }

      // 1. Check whether this line is a data row using the detected column bands.
      if (activeCols !== null && activeCols.name !== null) {
        const cols = activeCols;
        const nameBand = activeCols.name;
        const piiCount = sorted.filter((it) =>
          cols.piiBands.some((b) => it.x >= b.min && it.x < b.max),
        ).length;
        const leftAnchorPii = sorted.some(
          (it) => it.x < nameBand.min && /^\d{5,12}$/u.test(words(it.str)),
        );
        const nameRaw = readBandText(row, cols.name);
        const dateRaw = readBandText(row, cols.startDate);
        const statusRaw = readBandText(row, cols.status);
        const methodRaw = readBandText(row, cols.method);

        const isDataRow =
          (leftAnchorPii || piiCount > 0 || parseStrictIsoDate(dateRaw) !== null) &&
          nameRaw !== '' &&
          !/^(?:district|office|position)\s*:/iu.test(fullLine);

        if (isDataRow) {
          droppedPiiTokens += piiCount + (leftAnchorPii ? 1 : 0);
          if (currentUnit === null || currentOffice === null) continue;
          if (/^(?:vacant|open|unfilled|none)$/iu.test(nameRaw)) {
            continue;
          }
          if (statusRaw !== '' && !/^(?:a|active)$/iu.test(statusRaw)) {
            continue;
          }

          // CRITICAL: In OR DP-012(A), the printed date is ALWAYS termStart, NEVER termEnd.
          const termStart = parseStrictIsoDate(dateRaw);
          if (termStart !== null && termStart > readOn) {
            futureTermStartRows += 1;
            continue;
          }

          const flipped = flipLastFirstName(nameRaw);
          const holder = parseGuardedHolder(flipped, placeNames, diagMut);
          if (holder === null) continue;

          const selection: 'elected' | 'appointed' = /\b(?:appoint|appt)/iu.test(
            `${methodRaw} ${statusRaw}`,
          )
            ? 'appointed'
            : 'elected';

          const quoteParts = [
            currentUnit.name,
            currentOffice.officeTitle,
            currentOffice.seat,
            holder.full,
            selection,
            termStart ? `term started ${termStart}` : null,
          ].filter((part): part is string => part !== null && part !== '');

          const built = directoryRow({
            directory: entry.directory,
            unit: {
              state: entry.state,
              name: currentUnit.name,
              kind: currentUnit.kind,
              county: entry.county,
            },
            officeTitle: currentOffice.officeTitle,
            bodyName: currentOffice.bodyName,
            seat: currentOffice.seat,
            holder,
            role: currentOffice.role,
            termStart,
            termEnd: null,
            selection,
            sourceUrl,
            quote: words(quoteParts.join(' | ')),
            readOn,
            asOf: editionDate,
          });
          if (!rowCarriesContact(built)) {
            rows.push(built);
            currentPositionFilled = true;
          }
          continue;
        }
      }

      // 2. Skip non-local federal/state/judicial/advisory headings.
      if (VOTER_REPORT_NON_LOCAL_RE.test(fullLine)) {
        closeCurrentPosition();
        currentUnit = null;
        currentOffice = null;
        skippedNonLocalRows += 1;
        continue;
      }

      // 3. Explicit District/Jurisdiction or Position/Office labels.
      const strippedLine = words(
        fullLine.replace(/^(?:district|jurisdiction|entity|office|position)\s*:\s*/iu, ''),
      );

      // Guard against embedded `<Unit>, <Office>` lines (e.g. `City of Brookings, Mayor` after a fire district).
      const embedded = splitEmbeddedUnitAndOffice(strippedLine, entry.skip_words);
      if (embedded !== null) {
        closeCurrentPosition();
        currentUnit = embedded.unit;
        const officeClass = classifyOfficeHeading(
          embedded.officeText,
          currentUnit.kind,
          entry.skip_words,
        );
        if (officeClass?.kind === 'elected') {
          currentOffice = officeClass;
          positionsCount += 1;
        } else {
          currentOffice = null;
        }
        continue;
      }

      const unitCheck = classifyUnitHeading(strippedLine, entry.skip_words);
      if (unitCheck !== null) {
        closeCurrentPosition();
        if (unitCheck.kind === 'skipped') {
          currentUnit = null;
          currentOffice = null;
          skippedNonLocalRows += 1;
        } else {
          currentUnit = { name: unitCheck.name, kind: unitCheck.unitKind };
          currentOffice = null;
          placeNames.add(unitCheck.name.toLowerCase());
        }
        continue;
      }

      if (currentUnit !== null) {
        const officeCheck = classifyOfficeHeading(strippedLine, currentUnit.kind, entry.skip_words);
        if (officeCheck !== null) {
          closeCurrentPosition();
          if (officeCheck.kind === 'closed') {
            currentOffice = null;
            skippedNonLocalRows += 1;
          } else {
            currentOffice = officeCheck;
            positionsCount += 1;
          }
          continue;
        }
      }
    }
  }

  closeCurrentPosition();

  return {
    rows,
    unreadLines,
    diagnostics: {
      reportKind: 'or_dp012a',
      editionDate,
      refusedPreElectionEdition: false,
      positionsCount,
      vacantPositions,
      expiredTermRows: 0,
      futureTermStartRows,
      skippedNonLocalRows,
      droppedPiiTokens,
      refusedPlaceNames: diagMut.refusedPlaceNames,
      rejectedFirms: diagMut.rejectedFirms,
      guardFailed: false,
    },
  };
}

/**
 * Parses pipe- or tab-delimited text rows extracted from an Oregon `DP-012(A)` Board Member Report,
 * dropping Voter ID, Address, Phone, and Email columns by header index (or PII pattern) at read
 * time and mapping the printed date strictly to `termStart` (never `termEnd`).
 */
export function parseOrDp012aLines(options: ParseVoterReportLinesOptions): VoterReportParseResult {
  const { entry, lines, sourceUrl, readOn, units, extraPlaceNames } = options;
  const pageRows: PdfLine[] = [];
  let y = 800;
  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (/\t|\|/u.test(line)) {
      const cells = line.split(/\t|\|/u).map((c) => words(c));
      const pdfRow = cells.map((cell, idx) => ({
        str: cell,
        x: 20 + idx * 110,
        y,
        width: Math.max(cell.length * 5, 20),
      }));
      pageRows.push(pdfRow);
    } else {
      pageRows.push([{ str: line, x: 20, y, width: line.length * 5 }]);
    }
    y -= 12;
  }
  return parseOrDp012aPages({
    entry,
    pages: [pageRows],
    sourceUrl,
    readOn,
    ...(units !== undefined ? { units } : {}),
    ...(extraPlaceNames !== undefined ? { extraPlaceNames } : {}),
  });
}

/**
 * Parses California Elections Report `OIMR011` (Incumbent List by Office ID) PDFs strictly by
 * x-coordinate column bands:
 * - Drops Voter ID, Residence Address, Mailing Address, Phone, and Email columns at read time.
 * - Excludes non-local offices (federal, state, Court of Appeal / Superior Court judicial,
 *   Municipal Advisory Councils / MACs, central committees).
 * - Parses both `termStart` and `termEnd` and filters out terms expired before `readOn` (including
 *   California December 4 special district and December 11 school district expirations).
 */
export function parseCaOimr011Pages(options: ParseVoterReportPagesOptions): VoterReportParseResult {
  const { entry, pages, sourceUrl, readOn, units, extraPlaceNames } = options;
  const firstPageText = words((pages[0] ?? []).flatMap((row) => row.map((it) => it.str)).join(' '));
  const editionDate = resolveEditionDate(
    entry.edition_date,
    extractEditionDateFromText(firstPageText) ?? parseStrictIsoDate(firstPageText),
  );

  const { placeNames } = buildCountyPlaceIndex(entry, units, extraPlaceNames);
  const diagMut = { refusedPlaceNames: [] as string[], rejectedFirms: [] as string[] };
  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];

  let activeCols: DetectedColumnLayout | null = null;
  let currentUnit: { readonly name: string; readonly kind: DirectoryUnitKind } | null = null;
  let currentOffice: {
    readonly officeTitle: string;
    readonly bodyName: string | null;
    readonly seat: string | null;
    readonly role: string | null;
  } | null = null;
  let positionsCount = 0;
  let vacantPositions = 0;
  let expiredTermRows = 0;
  let futureTermStartRows = 0;
  let skippedNonLocalRows = 0;
  let droppedPiiTokens = 0;

  for (const page of pages) {
    const detected = detectVoterReportColumns(page);
    if (detected !== null) activeCols = detected;

    for (const row of page) {
      const sorted = [...row].sort((a, b) => a.x - b.x);
      const fullLine = words(sorted.map((it) => it.str).join(' '));
      if (fullLine === '') continue;

      if (
        /^(?:OIMR011|Incumbent\s+List|Page\s+\d+|Run\s+Date|Report\s+Date|Ventura\s+County\s+Clerk)/iu.test(
          fullLine,
        ) ||
        (/\b(?:Name|Incumbent)\b/iu.test(fullLine) && VOTER_REPORT_PII_HEADER_RE.test(fullLine))
      ) {
        continue;
      }

      // 1. Check whether this row is an incumbent data row inside detected column bands.
      if (activeCols !== null && activeCols.name !== null) {
        const cols = activeCols;
        const nameBand = activeCols.name;
        const piiCount = sorted.filter((it) =>
          cols.piiBands.some((b) => it.x >= b.min && it.x < b.max),
        ).length;
        const leftAnchorPii = sorted.some(
          (it) => it.x < nameBand.min && /^\d{5,12}$/u.test(words(it.str)),
        );
        const nameRaw = readBandText(row, cols.name);
        const startRaw = readBandText(row, cols.startDate);
        const endRaw = readBandText(row, cols.endDate);
        const methodRaw = readBandText(row, cols.method);

        const hasDate =
          parseStrictIsoDate(startRaw) !== null || parseStrictIsoDate(endRaw) !== null;
        const isDataRow =
          (hasDate || piiCount > 0 || leftAnchorPii) &&
          nameRaw !== '' &&
          !looksLikePiiCell(nameRaw) &&
          !/^(?:office\s+id|district|for\s+)/iu.test(fullLine);

        if (isDataRow) {
          droppedPiiTokens += piiCount + (leftAnchorPii ? 1 : 0);
          if (currentUnit === null || currentOffice === null) {
            skippedNonLocalRows += 1;
            continue;
          }
          if (/^(?:vacant|open|unfilled|none)$/iu.test(nameRaw)) {
            vacantPositions += 1;
            continue;
          }

          const termStart = parseStrictIsoDate(startRaw);
          const termEnd =
            parseStrictIsoDate(endRaw) ??
            parseCountyTermEnd(endRaw, { state: entry.state, unitKind: currentUnit.kind });

          if (termStart !== null && termStart > readOn) {
            futureTermStartRows += 1;
            continue;
          }

          if (
            termEnd !== null &&
            !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)
          ) {
            expiredTermRows += 1;
            continue;
          }

          const flipped = flipLastFirstName(nameRaw);
          const holder = parseGuardedHolder(flipped, placeNames, diagMut);
          if (holder === null) continue;

          const selection: 'elected' | 'appointed' = /\bappointed\s+in\s+lieu\b/iu.test(methodRaw)
            ? 'elected'
            : /\b(?:appoint|appt)/iu.test(methodRaw)
              ? 'appointed'
              : 'elected';

          const quoteParts = [
            currentUnit.name,
            currentOffice.officeTitle,
            currentOffice.seat,
            holder.full,
            selection,
            termStart ? `term started ${termStart}` : null,
            termEnd ? `term ends ${termEnd}` : null,
          ].filter((part): part is string => part !== null && part !== '');

          const built = directoryRow({
            directory: entry.directory,
            unit: {
              state: entry.state,
              name: currentUnit.name,
              kind: currentUnit.kind,
              county: entry.county,
            },
            officeTitle: currentOffice.officeTitle,
            bodyName: currentOffice.bodyName,
            seat: currentOffice.seat,
            holder,
            role: currentOffice.role,
            termStart,
            termEnd,
            selection,
            sourceUrl,
            quote: words(quoteParts.join(' | ')),
            readOn,
            asOf: editionDate,
          });
          if (!rowCarriesContact(built)) {
            rows.push(built);
          }
          continue;
        }
      }

      // 2. Strip optional leading numeric office ID code (`0412 - Ojai Valley Sanitary District`, `Office ID 104: ...`).
      const stripped = words(
        fullLine.replace(
          /^(?:office\s+id\s*:?\s*[A-Z0-9-]{1,16}|[A-Z]{0,4}\d[A-Z0-9-]{1,12})\s*[-–—:]\s*/iu,
          '',
        ),
      );

      // 3. Reject Federal, State, Judicial (Court of Appeal / Superior Court), and MAC/advisory blocks.
      if (VOTER_REPORT_NON_LOCAL_RE.test(stripped) || VOTER_REPORT_NON_LOCAL_RE.test(fullLine)) {
        currentUnit = null;
        currentOffice = null;
        skippedNonLocalRows += 1;
        continue;
      }

      const embedded = splitEmbeddedUnitAndOffice(stripped, entry.skip_words);
      if (embedded !== null) {
        currentUnit = embedded.unit;
        const officeClass = classifyOfficeHeading(
          embedded.officeText,
          currentUnit.kind,
          entry.skip_words,
        );
        if (officeClass?.kind === 'elected') {
          currentOffice = officeClass;
          positionsCount += 1;
        } else {
          currentOffice = null;
        }
        continue;
      }

      const unitCheck = classifyUnitHeading(stripped, entry.skip_words);
      if (unitCheck !== null) {
        if (unitCheck.kind === 'skipped') {
          currentUnit = null;
          currentOffice = null;
          skippedNonLocalRows += 1;
        } else {
          currentUnit = { name: unitCheck.name, kind: unitCheck.unitKind };
          currentOffice = null;
          placeNames.add(unitCheck.name.toLowerCase());
        }
        continue;
      }

      if (currentUnit !== null) {
        const officeCheck = classifyOfficeHeading(stripped, currentUnit.kind, entry.skip_words);
        if (officeCheck !== null) {
          if (officeCheck.kind === 'closed') {
            currentOffice = null;
            skippedNonLocalRows += 1;
          } else {
            currentOffice = officeCheck;
            positionsCount += 1;
          }
          continue;
        }
      }
    }
  }

  return {
    rows,
    unreadLines,
    diagnostics: {
      reportKind: 'ca_oimr011',
      editionDate,
      refusedPreElectionEdition: false,
      positionsCount,
      vacantPositions,
      expiredTermRows,
      futureTermStartRows,
      skippedNonLocalRows,
      droppedPiiTokens,
      refusedPlaceNames: diagMut.refusedPlaceNames,
      rejectedFirms: diagMut.rejectedFirms,
      guardFailed: false,
    },
  };
}

/**
 * Parses pipe- or tab-delimited text rows extracted from a California `OIMR011` incumbent report,
 * dropping Voter ID, Address, Phone, and Email columns strictly at read time.
 */
export function parseCaOimr011Lines(options: ParseVoterReportLinesOptions): VoterReportParseResult {
  const { entry, lines, sourceUrl, readOn, units, extraPlaceNames } = options;
  const pageRows: PdfLine[] = [];
  let y = 800;
  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;
    if (/\t|\|/u.test(line)) {
      const cells = line.split(/\t|\|/u).map((c) => words(c));
      const pdfRow = cells.map((cell, idx) => ({
        str: cell,
        x: 20 + idx * 110,
        y,
        width: Math.max(cell.length * 5, 20),
      }));
      pageRows.push(pdfRow);
    } else {
      pageRows.push([{ str: line, x: 20, y, width: line.length * 5 }]);
    }
    y -= 12;
  }
  return parseCaOimr011Pages({
    entry,
    pages: [pageRows],
    sourceUrl,
    readOn,
    ...(units !== undefined ? { units } : {}),
    ...(extraPlaceNames !== undefined ? { extraPlaceNames } : {}),
  });
}

// --- Waseca County, MN sectioned column PDF directory parser ---

const WASECA_EXTERNAL_CITIES: ReadonlySet<string> = new Set(['elysian']);

const WASECA_IGNORED_LEFT_RE =
  /^(?:list\s+of\s+officials|for\s+the\s+year\s*:?|current\s+as\s+of\s*:?|meetings\s*:?|\([^)]+\)|\d{1,5}\s+.*|corner\s+of\b.*|[A-Za-z .'-]+,\s*MN\s+\d{5}(?:-\d{4})?)$/iu;

const WASECA_MONTH_MAP: Readonly<Record<string, number>> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function parseWasecaEditionDate(rawText: string): string | null {
  const dmY = /\bcurrent\s+as\s+of\s*:?\s*(\d{1,2})[-/\s]([A-Za-z]{3,9})[-/\s](\d{2,4})\b/iu.exec(
    rawText,
  );
  if (dmY?.[1] !== undefined && dmY[2] !== undefined && dmY[3] !== undefined) {
    const day = Number(dmY[1]);
    const month = WASECA_MONTH_MAP[dmY[2].slice(0, 3).toLowerCase()];
    const yearRaw = Number(dmY[3]);
    const year = yearRaw < 100 ? 2000 + yearRaw : yearRaw;
    if (month !== undefined && day >= 1 && day <= 31) {
      const iso = `${String(year)}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
      if (normalizeTermEndIso(iso) !== null) return iso;
    }
  }
  return extractEditionDateFromText(rawText);
}

type WasecaColumnBands = {
  readonly sectionMaxX: number;
  readonly officer: XBand;
  readonly position: XBand;
  readonly termEnds: XBand;
  readonly piiStartX: number;
};

function detectWasecaColumnBands(pages: readonly (readonly PdfLine[])[]): {
  readonly bands: WasecaColumnBands;
  readonly headerPage: number;
  readonly headerRow: number;
} | null {
  for (let pi = 0; pi < pages.length; pi++) {
    const page = pages[pi] ?? [];
    for (let ri = 0; ri < page.length; ri++) {
      const row = page[ri] ?? [];
      let officerX: number | null = null;
      let positionX: number | null = null;
      let termEndsX: number | null = null;
      let addressX: number | null = null;

      for (const it of row) {
        const label = words(it.str).toLowerCase();
        if (label === 'officer' && officerX === null) officerX = it.x;
        else if (label === 'position' && positionX === null) positionX = it.x;
        else if (label === 'term ends' && termEndsX === null) termEndsX = it.x;
        else if (label === 'address' && addressX === null) addressX = it.x;
      }

      if (
        officerX !== null &&
        positionX !== null &&
        termEndsX !== null &&
        addressX !== null &&
        officerX < positionX &&
        positionX < termEndsX &&
        termEndsX < addressX
      ) {
        return {
          bands: {
            sectionMaxX: officerX - 10,
            officer: { min: officerX - 10, max: positionX - 10 },
            position: { min: positionX - 10, max: termEndsX - 10 },
            termEnds: { min: termEndsX - 10, max: addressX - 10 },
            piiStartX: addressX - 10,
          },
          headerPage: pi,
          headerRow: ri,
        };
      }
    }
  }
  return null;
}

type WasecaSection =
  | { readonly kind: 'township'; readonly name: string }
  | { readonly kind: 'city'; readonly name: string; readonly external: boolean }
  | { readonly kind: 'county'; readonly name: string }
  | { readonly kind: 'skip_soil_water' }
  | { readonly kind: 'skip_staff' };

type WasecaOfficeSpec = {
  readonly officeTitle: string;
  readonly bodyName: string | null;
  readonly seat: string | null;
  readonly role: string | null;
};

function classifyWasecaPosition(
  section: WasecaSection,
  rawPosition: string,
): WasecaOfficeSpec | null {
  const pos = words(rawPosition);
  if (pos === '') return null;

  if (section.kind === 'township') {
    if (/^clerk$/iu.test(pos)) {
      return { officeTitle: 'Clerk', bodyName: null, seat: null, role: null };
    }
    if (/^treasurer$/iu.test(pos)) {
      return { officeTitle: 'Treasurer', bodyName: null, seat: null, role: null };
    }
    if (/^(?:chair(?:man|person)?|chair(?:man|person)?\s*\/\s*supervisor)$/iu.test(pos)) {
      return {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat: null,
        role: 'Chairman',
      };
    }
    if (/^vice[-\s]*chair(?:man|person)?$/iu.test(pos)) {
      return {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat: null,
        role: 'Vice Chair',
      };
    }
    if (/^supervisor$/iu.test(pos)) {
      return {
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        seat: null,
        role: null,
      };
    }
    return null;
  }

  if (section.kind === 'city') {
    if (/^mayor$/iu.test(pos)) {
      return { officeTitle: 'Mayor', bodyName: null, seat: null, role: null };
    }
    // City Administrator, City Manager, City Clerk, Deputy Clerk, Clerk, Treasurer, Clerk/Treasurer
    // are appointed municipal staff in these Minnesota cities.
    return null;
  }

  if (section.kind === 'county') {
    if (/^(?:county\s+)?sheriff$/iu.test(pos)) {
      return { officeTitle: 'Sheriff', bodyName: null, seat: null, role: null };
    }
    if (/^county\s+attorney$/iu.test(pos)) {
      return { officeTitle: 'County Attorney', bodyName: null, seat: null, role: null };
    }
    const dist = /^district\s+([1-9]\d?)$/iu.exec(pos);
    if (dist?.[1] !== undefined) {
      return {
        officeTitle: 'County Commissioner',
        bodyName: 'Board of Commissioners',
        seat: `District ${dist[1]}`,
        role: null,
      };
    }
    return null;
  }

  return null;
}

export type WasecaDirectoryDiagnostics = {
  readonly editionDate: string | null;
  readonly stopReason: 'changed_header' | 'changed_heading' | null;
  readonly changedHeading: string | null;
  readonly recognizedRows: number;
  readonly townshipRows: number;
  readonly countyRows: number;
  readonly cityRows: number;
  readonly heldCityRows: number;
  readonly heldTurnoverRows: number;
  readonly expiredTermRows: number;
  readonly droppedPiiTokens: number;
  readonly refusedPlaceNames: readonly string[];
  readonly rejectedFirms: readonly string[];
  readonly guardFailed: boolean;
};

export type WasecaDirectoryParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly unreadLines: readonly string[];
  readonly diagnostics: WasecaDirectoryDiagnostics;
};

/**
 * Parses the Waseca County, MN sectioned-column Elected Officials PDF strictly by detected
 * `Officer` / `Position` / `Term Ends` / `Address` column x-bands:
 * - Drops `Address`, `City`, `Zip`, and `Phone #1` columns and inline emails at read time.
 * - Parses 12 townships (Clerk, Treasurer, Chairman/Vice Chair/Supervisors), county officers
 *   (Sheriff, County Attorney, Commissioners Districts 1-5), and Waseca County city mayors.
 * - Holds pre-2027-01-05 city mayors until a post-handover edition arrives (Minn. Stat. 412.02),
 *   and honors March township turnover (`2027-03-09`) while treating even-year November townships
 *   (e.g. Woodville) as ending on the first Monday in January of the following year.
 * - Stops fail-closed (`guardFailed: true`) whenever the table header or a section heading changes.
 */
export function parseWasecaDirectoryPages(options: {
  readonly entry: CountyLocalDirectoryEntry;
  readonly pages: readonly (readonly PdfLine[])[];
  readonly sourceUrl: string;
  readonly readOn: string;
  readonly units?: readonly BJurisdiction[];
  readonly extraPlaceNames?: readonly string[];
}): WasecaDirectoryParseResult {
  const { entry, pages, sourceUrl, readOn, units, extraPlaceNames } = options;
  const firstPageText = words((pages[0] ?? []).flatMap((row) => row.map((it) => it.str)).join(' '));
  const editionDate = resolveEditionDate(entry.edition_date, parseWasecaEditionDate(firstPageText));

  const detected = detectWasecaColumnBands(pages);
  if (detected === null) {
    return {
      rows: [],
      unreadLines: [],
      diagnostics: {
        editionDate,
        stopReason: 'changed_header',
        changedHeading: null,
        recognizedRows: 0,
        townshipRows: 0,
        countyRows: 0,
        cityRows: 0,
        heldCityRows: 0,
        heldTurnoverRows: 0,
        expiredTermRows: 0,
        droppedPiiTokens: 0,
        refusedPlaceNames: [],
        rejectedFirms: [],
        guardFailed: true,
      },
    };
  }

  const { bands } = detected;
  const { placeNames } = buildCountyPlaceIndex(entry, units, extraPlaceNames);
  const diagMut = { refusedPlaceNames: [] as string[], rejectedFirms: [] as string[] };
  const unreadLines: string[] = [];

  type CandidateRecord = {
    readonly unitName: string;
    readonly unitKind: DirectoryUnitKind;
    readonly office: WasecaOfficeSpec;
    readonly holder: HolderName;
    readonly termYear: number | null;
  };

  const candidates: CandidateRecord[] = [];
  let activeSection: WasecaSection | null = null;
  let droppedPiiTokens = 0;
  let stoppedAtDistrictMap = false;

  // Initialize activeSection from any section heading printed immediately above the table header
  // (e.g., Page 1 lists `Alton Township` on the line above `Officer | Position | Term Ends`).
  const headerPageRows = pages[detected.headerPage] ?? [];
  for (let ri = 0; ri < detected.headerRow; ri++) {
    const preRow = headerPageRows[ri] ?? [];
    const preLeft = words(
      [...preRow]
        .filter((it) => it.x < bands.sectionMaxX)
        .sort((a, b) => a.x - b.x)
        .map((it) => it.str)
        .join(' '),
    );
    const twpPre = /^([A-Za-z][A-Za-z .'-]{1,50}?)\s+Township$/iu.exec(preLeft);
    if (twpPre?.[1] !== undefined) {
      const name = normalizeCase(twpPre[1]);
      activeSection = { kind: 'township', name };
      placeNames.add(name.toLowerCase());
      placeNames.add(`${name.toLowerCase()} township`);
    }
  }

  for (let pi = detected.headerPage; pi < pages.length && !stoppedAtDistrictMap; pi++) {
    const page = pages[pi] ?? [];
    for (let ri = 0; ri < page.length; ri++) {
      if (pi === detected.headerPage && ri <= detected.headerRow) continue;
      const row = page[ri] ?? [];
      const sorted = [...row].sort((a, b) => a.x - b.x);
      if (sorted.length === 0) continue;

      const leftText = words(
        sorted
          .filter((it) => it.x < bands.sectionMaxX)
          .map((it) => it.str)
          .join(' '),
      );

      if (leftText !== '') {
        if (/^commissioner\s+districts$/iu.test(leftText)) {
          stoppedAtDistrictMap = true;
          break;
        }
        const twpMatch = /^([A-Za-z][A-Za-z .'-]{1,50}?)\s+Township$/iu.exec(leftText);
        if (twpMatch?.[1] !== undefined) {
          const name = normalizeCase(twpMatch[1]);
          activeSection = { kind: 'township', name };
          placeNames.add(name.toLowerCase());
          placeNames.add(`${name.toLowerCase()} township`);
        } else if (/^City\s+of\s+([A-Za-z][A-Za-z .'-]{1,50})$/iu.test(leftText)) {
          const cityMatch = /^City\s+of\s+([A-Za-z][A-Za-z .'-]{1,50})$/iu.exec(leftText);
          const name = normalizeCase(cityMatch?.[1] ?? '');
          activeSection = {
            kind: 'city',
            name,
            external: WASECA_EXTERNAL_CITIES.has(name.toLowerCase()),
          };
          placeNames.add(name.toLowerCase());
        } else if (/^Soil\s*(?:&|and)\s*Water\b/iu.test(leftText)) {
          activeSection = { kind: 'skip_soil_water' };
        } else if (/^County\s+(?:Highway\s+Eng\.?|Ditch\s+Insp\.?)$/iu.test(leftText)) {
          activeSection = { kind: 'skip_staff' };
        } else if (/^County\s+(?:Sheriff|Attorney|Commissioners)$/iu.test(leftText)) {
          activeSection = { kind: 'county', name: entry.county };
        } else if (
          activeSection?.kind === 'skip_soil_water' &&
          /^(?:district\s+\d+|district\s+manager)$/iu.test(leftText)
        ) {
          // Sub-label inside Soil & Water section.
        } else if (!WASECA_IGNORED_LEFT_RE.test(leftText)) {
          return {
            rows: [],
            unreadLines: [],
            diagnostics: {
              editionDate,
              stopReason: 'changed_heading',
              changedHeading: leftText,
              recognizedRows: 0,
              townshipRows: 0,
              countyRows: 0,
              cityRows: 0,
              heldCityRows: 0,
              heldTurnoverRows: 0,
              expiredTermRows: 0,
              droppedPiiTokens,
              refusedPlaceNames: diagMut.refusedPlaceNames,
              rejectedFirms: diagMut.rejectedFirms,
              guardFailed: true,
            },
          };
        }
      }

      droppedPiiTokens += sorted.filter((it) => it.x >= bands.piiStartX).length;

      if (
        activeSection === null ||
        activeSection.kind === 'skip_soil_water' ||
        activeSection.kind === 'skip_staff' ||
        (activeSection.kind === 'city' && activeSection.external)
      ) {
        continue;
      }

      const positionText = readBandText(row, bands.position);
      if (positionText === '') continue;
      const office = classifyWasecaPosition(activeSection, positionText);
      if (office === null) continue;

      const rawOfficer = readBandText(row, bands.officer);
      if (rawOfficer === '') continue;

      // Strip inline email addresses before name parsing.
      const emailStripped = rawOfficer.replace(/\s*[-–—]?\s*\S+@\S+.*$/u, '').trim();
      if (emailStripped !== rawOfficer) droppedPiiTokens += 1;
      const nameOnly = words(emailStripped.replace(/\s*[-–—]+\s*$/u, ''));
      if (nameOnly === '' || /^(?:vacant|open|none|tbd|n\/a|unfilled)$/iu.test(nameOnly)) {
        continue;
      }

      let holder = parseGuardedHolder(nameOnly, placeNames, diagMut);
      if (holder === null && /["“”]/u.test(nameOnly)) {
        const withoutNickname = words(nameOnly.replace(/["“][^"”]+["”]/gu, ' '));
        holder = parseGuardedHolder(withoutNickname, placeNames, diagMut);
      }
      if (holder === null) {
        unreadLines.push(`${activeSection.name} | ${office.officeTitle} | ${nameOnly}`);
        continue;
      }

      const termText = readBandText(row, bands.termEnds);
      const yearMatch = /\b(20[2-3]\d)\b/u.exec(termText);
      const termYear = yearMatch?.[1] !== undefined ? Number(yearMatch[1]) : null;

      candidates.push({
        unitName: activeSection.name,
        unitKind: activeSection.kind,
        office,
        holder,
        termYear,
      });
    }
  }

  // Determine which townships follow MN's even-year November election cycle (e.g. Woodville:
  // 2026/2028/2030) rather than the March annual meeting cycle (e.g. 2027/2028/2029).
  const townshipYearsByName = new Map<string, number[]>();
  for (const cand of candidates) {
    if (cand.unitKind !== 'township' || cand.termYear === null) continue;
    const list = townshipYearsByName.get(cand.unitName) ?? [];
    list.push(cand.termYear);
    townshipYearsByName.set(cand.unitName, list);
  }
  const novemberTownships = new Set<string>();
  for (const [twpName, years] of townshipYearsByName.entries()) {
    if (years.length > 0 && years.every((y) => y % 2 === 0)) {
      novemberTownships.add(twpName);
    }
  }

  const editionIso = editionDate !== null ? normalizeTermEndIso(editionDate) : null;
  const turnoverHoldOn = entry.turnover_hold_on ?? null;
  const turnoverHoldActive =
    turnoverHoldOn !== null &&
    readOn >= turnoverHoldOn &&
    (editionIso === null || editionIso < turnoverHoldOn);

  // Minnesota city terms end on the first Monday in January (2027-01-04): hold pre-handover city
  // rows until a post-handover edition arrives on/after 2027-01-05.
  const mnCityHandoverOn = '2027-01-04';
  const mnCityEffectiveOn = '2027-01-05';
  const isMnPostHandoverEdition =
    editionDate !== null &&
    ((/^\d{4}$/u.test(editionDate) && Number(editionDate) >= 2027) ||
      (editionIso !== null && editionIso > mnCityHandoverOn));
  const mnCityHoldActive = !isMnPostHandoverEdition || readOn < mnCityEffectiveOn;

  const rows: DirectoryRow[] = [];
  let townshipRows = 0;
  let countyRows = 0;
  let cityRows = 0;
  let heldCityRows = 0;
  let heldTurnoverRows = 0;
  let expiredTermRows = 0;

  for (const cand of candidates) {
    let termEnd: string | null = null;
    if (cand.unitKind === 'township') {
      if (cand.termYear !== null) {
        termEnd = novemberTownships.has(cand.unitName)
          ? nthWeekdayOfMonth(cand.termYear + 1, 1, 1, 1)
          : resolveStatutoryBareYear(String(cand.termYear), 'MN', 'township');
      }
    } else if (cand.unitKind === 'county') {
      if (cand.termYear !== null) {
        // Minnesota county terms run through the first Monday in January following the election year.
        termEnd = nthWeekdayOfMonth(cand.termYear + 1, 1, 1, 1);
      }
    } else if (cand.unitKind === 'city') {
      termEnd =
        cand.termYear !== null
          ? nthWeekdayOfMonth(cand.termYear + 1, 1, 1, 1)
          : isMnPostHandoverEdition
            ? null
            : mnCityHandoverOn;
    }

    if (cand.unitKind === 'city' && mnCityHoldActive) {
      heldCityRows += 1;
      heldTurnoverRows += 1;
      continue;
    }

    if (termEnd !== null && !isTermCurrentForElection(termEnd, entry.last_election_date, readOn)) {
      expiredTermRows += 1;
      continue;
    }

    if (
      cand.unitKind === 'township' &&
      turnoverHoldActive &&
      (termEnd === null || termEnd <= turnoverHoldOn)
    ) {
      heldTurnoverRows += 1;
      continue;
    }

    const quoteParts = [
      cand.unitKind === 'township'
        ? `${cand.unitName} Township`
        : cand.unitKind === 'city'
          ? `City of ${cand.unitName}`
          : `${cand.unitName} County`,
      cand.office.officeTitle,
      cand.office.seat,
      cand.office.role,
      cand.holder.full,
      termEnd !== null ? `term ends ${termEnd}` : null,
    ].filter((part): part is string => part !== null && part !== '');

    const built = directoryRow({
      directory: entry.directory,
      unit: {
        state: entry.state,
        name: cand.unitName,
        kind: cand.unitKind,
        county: entry.county,
      },
      officeTitle: cand.office.officeTitle,
      bodyName: cand.office.bodyName,
      seat: cand.office.seat,
      holder: cand.holder,
      role: cand.office.role,
      termEnd,
      selection: 'elected',
      sourceUrl,
      quote: words(quoteParts.join(' | ')),
      readOn,
      asOf: editionDate,
    });
    if (!rowCarriesContact(built)) {
      rows.push(built);
      if (cand.unitKind === 'township') townshipRows += 1;
      else if (cand.unitKind === 'county') countyRows += 1;
      else if (cand.unitKind === 'city') cityRows += 1;
    }
  }

  return {
    rows,
    unreadLines: withoutContact(unreadLines),
    diagnostics: {
      editionDate,
      stopReason: null,
      changedHeading: null,
      recognizedRows: candidates.length,
      townshipRows,
      countyRows,
      cityRows,
      heldCityRows,
      heldTurnoverRows,
      expiredTermRows,
      droppedPiiTokens,
      refusedPlaceNames: diagMut.refusedPlaceNames,
      rejectedFirms: diagMut.rejectedFirms,
      guardFailed: false,
    },
  };
}

// --- Networked reader entry point ---

export type ReadCountyDirectoryOptions = {
  readonly units?: readonly CountyScopedJurisdiction[] | undefined;
  readonly previousRows?: readonly DirectoryRow[] | undefined;
  readonly seatLimits?: ReadonlyMap<string, number> | undefined;
  readonly dropOverSeatBodiesOnly?: boolean | undefined;
};

/**
 * County local directories held until a newer edition or reader cleanup lands:
 * - `nd-richland-townships-directory`: March 2024 edition predating the March 2026 annual meeting.
 * - `wi-pierce-local-directory`: held pending layout verification.
 * - `mo-linn-townships-directory`: undated web table held until a dated edition or second source proves it post-dates the April 2025 election.
 */
export const HELD_COUNTY_LOCAL_DIRECTORIES: ReadonlySet<string> = new Set([
  'nd-richland-townships-directory',
  'wi-pierce-local-directory',
  'mo-linn-townships-directory',
]);

/**
 * Reads one configured county local directory through the fetcher, streaming PDFs transiently so
 * personal contact details are never persisted, running all shared guards, and optionally merging
 * body-by-body against `previousRows`.
 */
/**
 * Parses the Yolo County ACE Special Districts page (`https://ace.yolocounty.gov/297/Special-Districts`),
 * which publishes each district's name in a tabbed accordion heading above a table of sitting
 * board members and dated vacancies (`Vacant MM/DD/YYYY`), each with its term range and next election.
 */
export function parseYoloSpecialDistrictsHtml(
  html: string,
  entry: Pick<CountyLocalDirectoryEntry, 'directory' | 'state' | 'county' | 'skip_words'>,
  opts: { readonly sourceUrl: string; readonly readOn: string },
): { readonly rows: readonly DirectoryRow[]; readonly unreadLines: readonly string[] } {
  const $ = load(html);
  $('script, style, noscript, nav, footer, header').remove();

  const rows: DirectoryRow[] = [];
  const unreadLines: string[] = [];
  let currentDistrict: string | null = null;
  let currentOfficeTitle = 'Director';

  const parseTermRange = (
    raw: string,
  ): { readonly termStart: string | null; readonly termEnd: string | null } => {
    const cleaned = words(raw);
    const parts = cleaned.split(/\s+\bto\b\s+/iu);
    if (parts.length === 2) {
      const start = parseCountyTermEnd(parts[0], {
        state: entry.state,
        unitKind: 'special_district',
      });
      const end = parseCountyTermEnd(parts[1], {
        state: entry.state,
        unitKind: 'special_district',
      });
      return { termStart: start, termEnd: end };
    }
    return {
      termStart: null,
      termEnd: parseCountyTermEnd(cleaned, {
        state: entry.state,
        unitKind: 'special_district',
      }),
    };
  };

  const parseNextElection = (
    raw: string,
  ): { readonly electionMonth: number | null; readonly electionYears: readonly number[] } => {
    const iso = parseCountyTermEnd(raw, { state: entry.state, unitKind: 'special_district' });
    if (iso === null) return { electionMonth: null, electionYears: [] };
    const year = Number(iso.slice(0, 4));
    const month = iso.length >= 7 ? Number(iso.slice(5, 7)) : null;
    return {
      electionMonth: month !== null && month >= 1 && month <= 12 ? month : null,
      electionYears: Number.isInteger(year) && year >= 2020 ? [year] : [],
    };
  };

  const parseVacancyDate = (raw: string): string | null => {
    const m = /^vacant\b\s*(.*)$/iu.exec(words(raw));
    if (m === null) return null;
    const rest = words(m[1] ?? '');
    if (rest === '') return null;
    return parseCountyTermEnd(rest, { state: entry.state, unitKind: 'special_district' });
  };

  $('ol.cpTabs, ul.cpTabs, h2, table').each((_idx, el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'ol' || tag === 'ul') {
      const heading = words($(el).text());
      if (heading !== '' && heading.length <= 140) {
        const classified = classifyUnitHeading(heading, entry.skip_words);
        if (classified?.kind === 'unit' && classified.unitKind === 'special_district') {
          currentDistrict = classified.name;
          currentOfficeTitle = 'Director';
        }
      }
      return;
    }

    if (tag === 'h2') {
      const text = words($(el).text());
      if (/^commissioner$/iu.test(text)) {
        currentOfficeTitle = 'Commissioner';
      } else if (/^director$/iu.test(text)) {
        currentOfficeTitle = 'Director';
      } else {
        const classified = classifyUnitHeading(text, entry.skip_words);
        if (classified?.kind === 'unit' && classified.unitKind === 'special_district') {
          currentDistrict = classified.name;
          currentOfficeTitle = 'Director';
        }
      }
      return;
    }

    if (tag !== 'table' || currentDistrict === null) return;
    const trs = $(el).find('tr').toArray();
    if (trs.length < 2) return;

    const headerCells = $(trs[0])
      .children('th, td')
      .toArray()
      .map((c) => words($(c).text()).toLowerCase());
    const officialIdx = headerCells.findIndex((h) => /\bofficial\b|\bname\b/u.test(h));
    if (officialIdx < 0) return;
    const divisionIdx = headerCells.findIndex((h) =>
      /\bdivision\b|\bdistrict\b|\barea\b|\bseat\b/u.test(h),
    );
    const termIdx = headerCells.findIndex((h) => /\bterm\b/u.test(h));
    const nextElectionIdx = headerCells.findIndex((h) => /\bnext\s+election\b/u.test(h));

    for (const tr of trs.slice(1)) {
      const cells = $(tr)
        .children('th, td')
        .toArray()
        .map((c) => words($(c).text()));
      const officialRaw = cells[officialIdx] ?? '';
      if (officialRaw === '') continue;

      const seatRaw = divisionIdx >= 0 ? (cells[divisionIdx] ?? '') : '';
      const seat = seatRaw !== '' ? seatRaw : null;
      const termRaw = termIdx >= 0 ? (cells[termIdx] ?? '') : '';
      const nextElectionRaw = nextElectionIdx >= 0 ? (cells[nextElectionIdx] ?? '') : '';
      const { termStart, termEnd } = parseTermRange(termRaw);
      const { electionMonth, electionYears } = parseNextElection(nextElectionRaw);

      const isVacant = /^vacant\b/iu.test(officialRaw);
      // Drop rows whose stated term is past the 1-year reader floor.
      if (isTermEndBeyondReaderFloor(termEnd, opts.readOn)) {
        continue;
      }

      if (isVacant) {
        const vacantDate = parseVacancyDate(officialRaw);
        const quoteParts = [
          currentDistrict,
          currentOfficeTitle,
          seat,
          officialRaw,
          termRaw !== '' ? `Term: ${termRaw}` : null,
          nextElectionRaw !== '' ? `Next Election: ${nextElectionRaw}` : null,
        ].filter((p): p is string => p !== null && p !== '');
        const built = directoryRow({
          directory: entry.directory,
          unit: {
            state: entry.state,
            name: currentDistrict,
            kind: 'special_district',
            county: entry.county,
          },
          officeTitle: currentOfficeTitle,
          bodyName: 'Board of Directors',
          seat,
          holder: null,
          termStart,
          termEnd,
          selection: 'elected',
          electionMonth,
          electionYears,
          sourceUrl: opts.sourceUrl,
          quote: words(quoteParts.join(' | ')),
          readOn: opts.readOn,
          asOf: vacantDate,
        });
        if (!rowCarriesContact(built)) rows.push(built);
        continue;
      }

      const holder = cleanHolderWithNameFallback(officialRaw);
      if (holder === null) {
        unreadLines.push(`${currentDistrict} | ${officialRaw}`);
        continue;
      }
      const quoteParts = [
        currentDistrict,
        currentOfficeTitle,
        seat,
        holder.full,
        termRaw !== '' ? `Term: ${termRaw}` : null,
        nextElectionRaw !== '' ? `Next Election: ${nextElectionRaw}` : null,
      ].filter((p): p is string => p !== null && p !== '');
      const built = directoryRow({
        directory: entry.directory,
        unit: {
          state: entry.state,
          name: currentDistrict,
          kind: 'special_district',
          county: entry.county,
        },
        officeTitle: currentOfficeTitle,
        bodyName: 'Board of Directors',
        seat,
        holder,
        termStart,
        termEnd,
        selection: 'elected',
        electionMonth,
        electionYears,
        sourceUrl: opts.sourceUrl,
        quote: words(quoteParts.join(' | ')),
        readOn: opts.readOn,
      });
      if (!rowCarriesContact(built)) rows.push(built);
    }
  });

  return { rows, unreadLines: withoutContact(unreadLines) };
}

/**
 * Minimum fetched payload size (bytes) at which returning zero rows from an HTTP 200 county
 * directory page is treated as a reader failure (`format`) rather than a silent empty success.
 */
export const SUBSTANTIAL_EMPTY_PAGE_BYTES = 2_048;

const DIAGNOSTIC_TITLE_LINE_RE =
  /\b(?:mayor|council|trustee|supervisor|clerk|treasurer|chair(?:man|person|woman)?|commissioner|alder(?:man|woman|person)?|select(?:man|woman|person)?|director|board\s+member|president|highway\s+commissioner|assessor)\b/iu;

export type CountyDirectoryLineDiagnostics = {
  readonly lines: number;
  readonly titleLines: number;
  readonly rowsFound: number;
  readonly droppedReasons: Readonly<Record<string, number>>;
};

/**
 * Summarises why a county local directory page produced few or zero rows: total non-empty lines,
 * lines containing an elected office title keyword, rows emitted, and counts of every drop reason.
 */
export function diagnoseCountyDirectoryLines(
  lines: readonly string[],
  parsed: Pick<CountyDirectoryParseResult, 'rows' | 'diagnostics' | 'unreadLines'>,
): CountyDirectoryLineDiagnostics {
  const nonEmpty = lines.filter((line) => line.trim() !== '');
  const titleLines = nonEmpty.filter((line) => DIAGNOSTIC_TITLE_LINE_RE.test(line)).length;
  const droppedReasons: Record<string, number> = {};
  if (parsed.diagnostics.heldTurnoverRows > 0) {
    droppedReasons['held_turnover'] = parsed.diagnostics.heldTurnoverRows;
  }
  if (parsed.diagnostics.missingPlacesInText.length > 0) {
    droppedReasons['missing_places'] = parsed.diagnostics.missingPlacesInText.length;
  }
  if (parsed.diagnostics.overSeatBodies.length > 0) {
    droppedReasons['over_seat_bodies'] = parsed.diagnostics.overSeatBodies.length;
  }
  if (parsed.unreadLines.length > 0) {
    droppedReasons['unread_lines'] = parsed.unreadLines.length;
  }
  if (parsed.rows.length === 0 && Object.keys(droppedReasons).length === 0 && nonEmpty.length > 0) {
    droppedReasons[titleLines > 0 ? 'layout_or_unit_unmatched' : 'no_title_lines'] =
      nonEmpty.length;
  }
  return {
    lines: nonEmpty.length,
    titleLines,
    rowsFound: parsed.rows.length,
    droppedReasons,
  };
}

const MANITOWOC_TREASURER_HEADING_RE =
  /^(Town|Village|City)\s+of\s+([A-Za-z][A-Za-z .'-]{1,60})$/iu;

export type WiManitowocTreasurersParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly heldByTurnover: boolean;
  readonly unreadLines: readonly string[];
};

/**
 * Pure column-based parser for the Manitowoc County, Wisconsin Municipal Treasurers PDF
 * (`Listing-of-Treasurers-10-25.pdf`), where municipalities stand in multi-column blocks with
 * the treasurer's name directly on the next line followed by address, phone, and email.
 *
 * Strips quoted nicknames, drops all contact details, and enforces the April 20, 2027 Wisconsin
 * spring election turnover hold when the edition predates the hold date.
 */
export function parseWiManitowocTreasurersPages(
  pages: readonly (readonly PdfLine[])[],
  entry: Pick<
    CountyLocalDirectoryEntry,
    'directory' | 'county' | 'edition_date' | 'turnover_hold_on'
  >,
  sourceUrl: string,
  readOn: string,
): WiManitowocTreasurersParseResult {
  const holdOn = entry.turnover_hold_on ?? null;
  const editionDate = entry.edition_date ?? null;
  if (holdOn !== null && readOn >= holdOn && (editionDate === null || editionDate < holdOn)) {
    return { rows: [], heldByTurnover: true, unreadLines: [] };
  }

  const rows: DirectoryRow[] = [];
  const unread: string[] = [];
  const seen = new Set<string>();

  for (const page of pages) {
    // Discover column x-anchors from municipal heading items on this page.
    const rawAnchors: number[] = [];
    for (const line of page) {
      for (const item of line) {
        if (MANITOWOC_TREASURER_HEADING_RE.test(words(item.str))) {
          rawAnchors.push(item.x);
        }
      }
    }
    rawAnchors.sort((a, b) => a - b);
    const anchors: number[] = [];
    for (const x of rawAnchors) {
      const prev = anchors.at(-1);
      if (prev === undefined || x - prev > 35) {
        anchors.push(x);
      }
    }
    if (anchors.length === 0) continue;

    // Partition every line's items into column buckets by nearest anchor to the left.
    const colLines: string[][] = anchors.map(() => []);
    for (const line of page) {
      const bucketItems: PdfLine[number][][] = anchors.map(() => []);
      for (const item of line) {
        let colIdx = 0;
        for (let c = 0; c < anchors.length; c += 1) {
          if (item.x + 15 >= (anchors[c] ?? 0)) {
            colIdx = c;
          }
        }
        bucketItems[colIdx]?.push(item);
      }
      for (let c = 0; c < anchors.length; c += 1) {
        const items = bucketItems[c];
        if (items === undefined || items.length === 0) continue;
        const text = words(
          [...items]
            .sort((a, b) => a.x - b.x)
            .map((it) => it.str)
            .join(' '),
        );
        if (text !== '') colLines[c]?.push(text);
      }
    }

    // Walk each column top-to-bottom: municipal heading -> treasurer name on the very next line.
    for (const lines of colLines) {
      let pending: {
        readonly unitLabel: string;
        readonly unitName: string;
        readonly unitKind: DirectoryUnitKind;
        readonly officeTitle: string;
      } | null = null;

      for (const line of lines) {
        const heading = MANITOWOC_TREASURER_HEADING_RE.exec(line);
        if (heading?.[1] !== undefined && heading[2] !== undefined) {
          const rawKind = heading[1].toLowerCase();
          const unitKind: DirectoryUnitKind =
            rawKind === 'city' ? 'city' : rawKind === 'village' ? 'village' : 'town';
          const prefix = rawKind === 'city' ? 'City' : rawKind === 'village' ? 'Village' : 'Town';
          pending = {
            unitLabel: line,
            unitName: normalizeCase(heading[2]),
            unitKind,
            officeTitle: `${prefix} Treasurer`,
          };
          continue;
        }

        if (pending === null) continue;
        const current = pending;
        pending = null;

        // Strip quoted nicknames (e.g. `Avery “Ace” Alder` -> `Avery Alder`) and any trailing contact tokens.
        const cleanedName = words(
          line
            .replace(/[“"'][^“”"']{1,24}[”"']/gu, ' ')
            .replace(/\s*\([^)]*\)\s*/gu, ' ')
            .replace(/\S+@\S+/gu, ' ')
            .replace(/\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}.*$/u, ''),
        );
        const holder = holderName(cleanedName);
        if (holder === null) {
          unread.push(`manitowoc_unparsed_name | ${current.unitLabel}`);
          continue;
        }

        const dedupKey = `${current.unitKind}|${current.unitName.toLowerCase()}|${holder.full.toLowerCase()}`;
        if (seen.has(dedupKey)) continue;
        seen.add(dedupKey);

        const row = directoryRow({
          directory: entry.directory,
          unit: {
            state: 'WI',
            name: current.unitName,
            kind: current.unitKind,
            county: entry.county,
          },
          officeTitle: current.officeTitle,
          bodyName: current.officeTitle,
          holder,
          selection: 'elected',
          sourceUrl,
          quote: words(`${current.unitLabel} | ${current.officeTitle} | ${holder.full}`),
          readOn,
          asOf: editionDate,
        });
        if (!rowCarriesContact(row)) {
          rows.push(row);
        }
      }
    }
  }

  return {
    rows: cleanRows(rows).rows,
    heldByTurnover: false,
    unreadLines: withoutContact(unread),
  };
}

export async function readCountyLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
  options: ReadCountyDirectoryOptions = {},
): Promise<DirectoryRead> {
  const readOn = ctx.now.toISOString().slice(0, 10);
  if (
    entry.enabled === false ||
    HELD_COUNTY_LOCAL_DIRECTORIES.has(entry.directory) ||
    (entry.effective_from !== null && entry.effective_from > readOn)
  ) {
    return { kind: 'deferred', directory: entry.directory };
  }

  if (entry.shape === 'town_pages') {
    return readMnCountyTownPages(
      ctx,
      entry,
      options.units !== undefined ? { units: options.units } : {},
    );
  }

  if (entry.shape === 'county_town_pages') {
    return readCountyTownPages(ctx, entry);
  }

  if (entry.shape === 'wi_green_directory_pdf') {
    return readWiGreenCountyDirectoryPdf(ctx, entry);
  }

  if (entry.shape === 'il_county_book') {
    return readIlCountyBook(ctx, entry);
  }

  if (isWiCountyBoardDirectory(entry.directory)) {
    return readWiCountyBoard(ctx, entry);
  }

  if (entry.shape === 'mi_wi_county_book') {
    return readMiWiCountyBook(ctx, entry);
  }

  if (entry.shape === 'plains_county_book') {
    return readPlainsCountyDirectory(ctx, entry);
  }

  if (entry.shape === 'oh_county_book') {
    return readOhCountyDirectory(ctx, entry);
  }

  if (entry.shape === 'cell_book') {
    return readCountyCellBook(ctx, entry);
  }

  if (entry.shape === 'midwest_local_book') {
    return readMidwestLocalDirectory(ctx, entry);
  }

  if (entry.shape === 'mo_local_book') {
    return readMoLocalDirectory(ctx, entry);
  }

  const applySubReaderTurnoverHold = (result: DirectoryRead): DirectoryRead => {
    const holdOn = entry.turnover_hold_on ?? null;
    if (holdOn === null || readOn < holdOn || result.kind !== 'ok') return result;
    const edIso =
      entry.edition_date !== null
        ? (normalizeTermEndIso(entry.edition_date) ?? entry.edition_date)
        : null;
    if (edIso !== null && edIso >= holdOn) return result;
    const cutoffMs = Date.parse(`${holdOn}T00:00:00.000Z`) + 31 * 86_400_000;
    const futureTermCutoff = new Date(cutoffMs).toISOString().slice(0, 10);
    const keptRows = result.rows.filter((row) => {
      if (row.asOf !== null && row.asOf >= holdOn) return true;
      if (row.termEnd !== null) {
        const endIso = normalizeTermEndIso(row.termEnd);
        if (endIso !== null && endIso > futureTermCutoff) return true;
      }
      return false;
    });
    return { ...result, rows: keptRows };
  };

  if (entry.shape === 'ca_voter_feed') {
    return applySubReaderTurnoverHold(await readCaVoterFeedDirectory(ctx, entry));
  }

  if (entry.shape === 'ca_registrar_directory') {
    return applySubReaderTurnoverHold(await readCaRegistrarDirectory(ctx, entry));
  }

  if (entry.shape === 'fl_soe_directory') {
    return applySubReaderTurnoverHold(await readFlSoeDirectory(ctx, entry));
  }

  if (entry.shape === 'midatlantic_local_directory') {
    return applySubReaderTurnoverHold(await readMidAtlanticLocalDirectory(ctx, entry));
  }

  if (entry.shape === 'south_local_directory') {
    return applySubReaderTurnoverHold(await readSouthLocalDirectory(ctx, entry));
  }

  if (entry.shape === 'id_or_local_directory') {
    return applySubReaderTurnoverHold(await readIdOrLocalDirectory(ctx, entry));
  }

  if (entry.shape === 'nj_county_directory') {
    return applySubReaderTurnoverHold(await readNjCountyDirectory(ctx, entry));
  }

  if (entry.shape === 'wy_budget_forms') {
    return readWyBudgetForms(ctx, entry);
  }

  if (entry.shape === 'wy_county_directory') {
    return readWyCountyDirectory(ctx, entry);
  }

  if (entry.shape === 'pa_county_directory') {
    return readPaCountyDirectory(ctx, entry);
  }

  if (entry.shape === 'tx_county_tax_directory') {
    return readTxCountyTaxDirectory(ctx, entry);
  }

  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;
  const streamOpts: { readonly anonymousSession?: true } =
    entry.directory === 'ny-erie-local-directory' ? { anonymousSession: true } : {};

  if (entry.edition_link.pick === 'newest_year') {
    const landing = await streamTransient(
      ctx,
      entry.landing_url,
      entry.state,
      undefined,
      streamOpts,
    );
    if (landing.kind !== 'ok') return readFailure(entry.directory, landing);
    documents += 1;
    const discovered = discoverEditionUrl(
      landing.bytes.toString('utf8'),
      landing.finalUrl,
      entry.edition_link,
    );
    if (discovered === null) {
      return { kind: 'not_found', directory: entry.directory, url: entry.landing_url };
    }
    targetUrl = discovered.url;
  }

  if (hasCustomPaNjCountyParser(entry.directory)) {
    const customRead = await readCustomPaNjCountyDirectory(ctx, entry, targetUrl, documents);
    if (
      customRead.kind === 'ok' &&
      options.previousRows !== undefined &&
      options.previousRows.length > 0
    ) {
      const merged = compareCountyDirectoryEditions(options.previousRows, customRead.rows).merged;
      return finalizeDirectoryRead(
        entry.directory,
        targetUrl,
        merged,
        customRead.counts.documents,
        customRead.unreadLines,
      );
    }
    return customRead;
  }

  const fetched = await streamTransient(
    ctx,
    targetUrl,
    entry.state,
    entry.max_bytes ?? undefined,
    streamOpts,
  );
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  if (entry.directory === 'wi-manitowoc-treasurers') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    const parsedTreasurers = parseWiManitowocTreasurersPages(
      pages,
      entry,
      fetched.finalUrl,
      readOn,
    );
    if (parsedTreasurers.heldByTurnover && parsedTreasurers.rows.length === 0) {
      return { kind: 'deferred', directory: entry.directory };
    }
    if (parsedTreasurers.rows.length === 0) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    return finalizeDirectoryRead(
      entry.directory,
      fetched.finalUrl,
      parsedTreasurers.rows,
      documents,
      parsedTreasurers.unreadLines,
    );
  }

  if (entry.directory === 'ca-yolo-special-districts') {
    const parsedYolo = parseYoloSpecialDistrictsHtml(fetched.bytes.toString('utf8'), entry, {
      sourceUrl: fetched.finalUrl,
      readOn,
    });
    const finalRows =
      options.previousRows !== undefined && options.previousRows.length > 0
        ? compareCountyDirectoryEditions(options.previousRows, parsedYolo.rows).merged
        : parsedYolo.rows;
    return finalizeDirectoryRead(
      entry.directory,
      fetched.finalUrl,
      finalRows,
      documents,
      parsedYolo.unreadLines,
    );
  }

  if (entry.format === 'pdf' && entry.shape === 'waseca_directory') {
    if (!isPdfBytes(fetched.bytes)) {
      ctx.log.warn('county_local_directory_stopped', {
        directory: entry.directory,
        reason: 'invalid_pdf',
      });
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    const parsedWaseca = parseWasecaDirectoryPages({
      entry,
      pages,
      sourceUrl: fetched.finalUrl,
      readOn,
      ...(options.units !== undefined ? { units: options.units } : {}),
    });
    if (parsedWaseca.diagnostics.guardFailed) {
      ctx.log.warn('county_local_directory_stopped', {
        directory: entry.directory,
        reason: parsedWaseca.diagnostics.stopReason ?? 'guard_failed',
        ...(parsedWaseca.diagnostics.changedHeading !== null
          ? { changedHeading: parsedWaseca.diagnostics.changedHeading }
          : {}),
      });
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const finalRows =
      options.previousRows !== undefined && options.previousRows.length > 0
        ? compareCountyDirectoryEditions(options.previousRows, parsedWaseca.rows).merged
        : parsedWaseca.rows;
    if (finalRows.length === 0) {
      ctx.log.warn('county_local_directory_empty', {
        directory: entry.directory,
        rows: 0,
        heldTurnoverRows: parsedWaseca.diagnostics.heldTurnoverRows,
      });
    }
    return finalizeDirectoryRead(
      entry.directory,
      fetched.finalUrl,
      finalRows,
      documents,
      parsedWaseca.unreadLines,
    );
  }

  if (
    entry.format === 'pdf' &&
    entry.shape === 'voter_report' &&
    entry.voter_report_kind !== null
  ) {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    const parsedReport =
      entry.voter_report_kind === 'or_dp012a'
        ? parseOrDp012aPages({
            entry,
            pages,
            sourceUrl: fetched.finalUrl,
            readOn,
            ...(options.units !== undefined ? { units: options.units } : {}),
          })
        : parseCaOimr011Pages({
            entry,
            pages,
            sourceUrl: fetched.finalUrl,
            readOn,
            ...(options.units !== undefined ? { units: options.units } : {}),
          });
    let reportRows: readonly DirectoryRow[] = parsedReport.rows;
    let reportPlacesPrinted = new Set(
      reportRows.map((r) => `${r.unit.kind ?? ''}|${normalizePlaceKey(r.unit.name)}`),
    ).size;
    let reportRowsHeld = parsedReport.diagnostics.expiredTermRows;
    if (
      entry.voter_report_kind === 'ca_oimr011' &&
      options.units !== undefined &&
      options.units.length > 0
    ) {
      const countyUnits = options.units.filter(
        (u) =>
          u.state === entry.state && u.census_active && unitBelongsToCounty(u, entry.county_geoid),
      );
      if (countyUnits.length > 0) {
        const tableLines = extractPdfTextLines(pages, false, true);
        const districtFallback = parseDistrictTableDirectory({
          entry,
          lines: tableLines,
          countyUnits,
          sourceUrl: fetched.finalUrl,
          readOn,
          editionDate: parsedReport.diagnostics.editionDate,
          undated: parsedReport.diagnostics.editionDate === null,
        });
        if (districtFallback.rows.length > reportRows.length) {
          reportRows = districtFallback.rows;
          reportPlacesPrinted = Math.max(reportPlacesPrinted, districtFallback.placesPrinted);
          reportRowsHeld += districtFallback.expiredTermRows;
        }
      }
    }
    if (parsedReport.diagnostics.guardFailed && reportRows.length === 0) {
      ctx.log.warn('county_local_directory_stopped', {
        directory: entry.directory,
        reason: 'voter_report_guard_failed',
      });
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const finalRows =
      options.previousRows !== undefined && options.previousRows.length > 0
        ? compareCountyDirectoryEditions(options.previousRows, reportRows).merged
        : reportRows;
    if (finalRows.length === 0) {
      ctx.log.warn('county_local_directory_empty', {
        directory: entry.directory,
        rows: 0,
      });
    }
    return finalizeDirectoryRead(
      entry.directory,
      fetched.finalUrl,
      finalRows,
      documents,
      parsedReport.unreadLines,
      { audit: { placesPrinted: reportPlacesPrinted, rowsHeld: reportRowsHeld } },
    );
  }

  if (entry.directory === 'mt-beaverhead-local-directory' && entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(fetched.bytes);
    const minuteLines = extractPdfTextLines(pages, false, false);
    const minuteRows = parseBeaverheadAcclamationMinutes(minuteLines, {
      directory: entry.directory,
      sourceUrl: fetched.finalUrl,
      readOn,
      asOf: entry.edition_date ?? '2026-05-26',
    });
    if (minuteRows.length > 0) {
      return finalizeDirectoryRead(entry.directory, fetched.finalUrl, minuteRows, documents);
    }
  }

  if (entry.directory === 'mt-prairie-local-directory' && entry.format === 'html') {
    const prairieRows = parseMtPrairieElectedOfficialsHtml(fetched.bytes.toString('utf8'), {
      directory: entry.directory,
      sourceUrl: fetched.finalUrl,
      readOn,
      asOf: entry.edition_date,
    });
    if (prairieRows.length < MT_PRAIRIE_MIN_EXPECTED_ROWS) {
      ctx.log.warn('mt_prairie_low_row_count', {
        directory: entry.directory,
        rows: prairieRows.length,
        minExpected: MT_PRAIRIE_MIN_EXPECTED_ROWS,
      });
    }
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, prairieRows, documents);
  }

  if (entry.directory === 'mt-daniels-local-directory' && entry.format === 'html') {
    const danielsRows = parseMtDanielsCountyBoardsHtml(fetched.bytes.toString('utf8'), {
      directory: entry.directory,
      sourceUrl: fetched.finalUrl,
      readOn,
      asOf: entry.edition_date,
    });
    return finalizeDirectoryRead(entry.directory, fetched.finalUrl, danielsRows, documents);
  }

  let lines: string[];
  let pdfPages: readonly (readonly PdfLine[])[] | null = null;
  if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    pdfPages = MN_TURNED_PAGES.has(entry.directory)
      ? await turnedPdfPageLines(fetched.bytes)
      : await pdfPageLines(fetched.bytes);
    lines = extractPdfTextLines(
      pdfPages,
      entry.column_split,
      entry.shape === 'table' || entry.shape === 'voter_report',
    );
  } else if (entry.format === 'xlsx') {
    if (!isZipBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    lines = await extractXlsxLines(fetched.bytes);
  } else if (entry.format === 'csv') {
    lines = extractCsvLines(fetched.bytes.toString('utf8'));
  } else {
    lines = extractHtmlLines(fetched.bytes.toString('utf8'));
  }
  lines = tidyMnTownLines(entry.directory, lines).map((line) =>
    // `SUPV: #1 Ada Example`, `#2 Bo Sample, 12 Road`: strip leading seat number before name.
    line.replace(/(^|:\s*)#\s?\d{1,2}\s+(?=\p{Lu})/u, '$1'),
  );

  const embeddedDocumentDate = extractEmbeddedDocumentDate({
    format: entry.format,
    bytes: fetched.bytes,
    readOn,
    directory: entry.directory,
  });

  const hasIlSpecialSection =
    pdfPages !== null && IL_SPECIAL_DISTRICT_SECTION_DIRECTORIES.has(entry.directory);
  // Keep generic expected_kinds narrowed away from special_district when a dedicated IL county
  // book section reader owns the library/park boards (prevents false positives such as Logan's).
  const genericEntry: CountyLocalDirectoryEntry = hasIlSpecialSection
    ? {
        ...entry,
        expected_kinds: entry.expected_kinds.filter((kind) => kind !== 'special_district'),
      }
    : entry;

  const parsed = parseCountyLocalDirectory({
    entry: genericEntry,
    lines,
    sourceUrl: fetched.finalUrl,
    readOn,
    embeddedDocumentDate,
    ...(options.units !== undefined ? { units: options.units } : {}),
    ...(options.seatLimits !== undefined ? { seatLimits: options.seatLimits } : {}),
    ...(options.dropOverSeatBodiesOnly !== undefined
      ? { dropOverSeatBodiesOnly: options.dropOverSeatBodiesOnly }
      : {}),
  });

  if (parsed.diagnostics.nySupremeCourt?.countMismatchAlarm) {
    ctx.log.warn('county_local_directory_ny_supreme_court_alarm', {
      directory: entry.directory,
      district: parsed.diagnostics.nySupremeCourt.district,
      parsedCount: parsed.diagnostics.nySupremeCourt.parsedCount,
      seatsInLaw: parsed.diagnostics.nySupremeCourt.seatsInLaw,
      accepted: parsed.diagnostics.nySupremeCourt.accepted,
    });
  }

  if (parsed.diagnostics.missingPlacesInText.length > 0) {
    ctx.log.warn('county_local_directory_missing_places', {
      directory: entry.directory,
      missingCount: parsed.diagnostics.missingPlacesInText.length,
      places: parsed.diagnostics.missingPlacesInText.slice(0, 20).map((m) => ({
        place: m.place,
        kind: m.kind,
        precedingUnit: m.precedingUnit,
      })),
    });
  }

  const specialSection =
    hasIlSpecialSection && pdfPages !== null
      ? parseIlCountyBookSpecialDistrictsPages(pdfPages, entry, fetched.finalUrl, readOn)
      : null;

  if (
    parsed.diagnostics.guardFailed &&
    (specialSection === null || specialSection.rows.length === 0)
  ) {
    ctx.log.warn('county_local_directory_stopped', {
      directory: entry.directory,
      reason: 'guard_failed',
      missingPlaces: parsed.diagnostics.missingPlacesInText.length,
      overSeatBodies: parsed.diagnostics.overSeatBodies.length,
    });
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }

  const mergedRows = [
    ...(parsed.diagnostics.guardFailed ? [] : parsed.rows),
    ...(specialSection?.rows ?? []),
  ];
  const mergedUnread = [
    ...(parsed.diagnostics.guardFailed ? [] : parsed.unreadLines),
    ...(specialSection?.unreadLines ?? []),
  ];

  const finalRows =
    options.previousRows !== undefined && options.previousRows.length > 0
      ? compareCountyDirectoryEditions(options.previousRows, mergedRows).merged
      : mergedRows;

  if (finalRows.length === 0) {
    const diag = diagnoseCountyDirectoryLines(lines, parsed);
    ctx.log.warn('county_local_directory_empty', {
      directory: entry.directory,
      rows: 0,
      bytes: fetched.bytes.byteLength,
      lines: diag.lines,
      titleLines: diag.titleLines,
      rowsFound: diag.rowsFound,
      droppedReasons: diag.droppedReasons,
      heldTurnoverRows: parsed.diagnostics.heldTurnoverRows,
    });
    if (fetched.bytes.byteLength >= SUBSTANTIAL_EMPTY_PAGE_BYTES) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  }

  const distinctUnits = new Set(
    finalRows.map((r) => `${r.unit.kind ?? ''}|${normalizePlaceKey(r.unit.name)}`),
  );
  const placesPrinted = distinctUnits.size + parsed.diagnostics.missingPlacesInText.length;
  const rowsHeld =
    parsed.diagnostics.heldTurnoverRows +
    parsed.diagnostics.expiredTermRows +
    parsed.diagnostics.overSeatBodies.reduce((sum, alarm) => sum + alarm.count, 0);

  return finalizeDirectoryRead(
    entry.directory,
    fetched.finalUrl,
    finalRows,
    documents,
    mergedUnread,
    { audit: { placesPrinted, rowsHeld } },
  );
}

// --- Beaverhead County, MT Acclamation Minutes Parser --------------------------------------------

const BEAVERHEAD_ACCLAMATION_RE =
  /\b(?:acclimation|acclamation|elected\s+by\s+accl[ai]mation|seated\s+by\s+accl[ai]mation|declared\s+elected)\b/iu;
const BEAVERHEAD_DISTRICT_RE =
  /\b([A-Z][A-Za-z0-9 .'-]{1,70}?\s+(?:Rural\s+Fire\s+District|Fire\s+(?:Protection\s+)?District|Water\s+(?:and\s+Sewer\s+)?District|Sewer\s+District|Hospital\s+District|Cemetery\s+District|Conservation\s+District|Irrigation\s+District|Park\s+District|Mosquito\s+District|Resort\s+Area\s+District)(?:\s+#?\d+)?)\b/u;
const BEAVERHEAD_SKIP_DISTRICT_RE = /\bwise\s+river\b/iu;

/**
 * Parses Beaverhead County Board of County Commissioners minutes (such as the May 26, 2026
 * minutes) that seat unopposed special-district trustees by acclamation (handling both
 * `"acclamation"` and `"acclimation"` spellings). Skips unmatched districts such as Wise River
 * Fire and drops any personal contact data.
 */
export function parseBeaverheadAcclamationMinutes(
  lines: readonly string[],
  opts: {
    readonly directory: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf: string;
  },
): readonly DirectoryRow[] {
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let activeDistrict: string | null = null;
  let inAcclamationBlock = false;

  const stripInlineContact = (text: string): string =>
    text
      .replace(/(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b/gu, '')
      .replace(/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/gu, '')
      .replace(/\s+/gu, ' ')
      .trim();

  const pushTrustee = (district: string, rawName: string, quote: string): void => {
    if (BEAVERHEAD_SKIP_DISTRICT_RE.test(district)) return;
    const scrubbed = stripInlineContact(rawName);
    const holder = cleanHolder(scrubbed);
    if (holder === null) return;
    const key = `${district.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    const row = directoryRow({
      directory: opts.directory,
      unit: {
        state: 'MT',
        kind: 'special_district',
        name: district,
        county: 'Beaverhead County',
      },
      holder,
      officeTitle: 'Trustee',
      seat: null,
      readOn: opts.readOn,
      asOf: opts.asOf,
      sourceUrl: opts.sourceUrl,
      quote: stripInlineContact(quote).slice(0, 220),
    });
    if (!rowCarriesContact(row)) {
      rows.push(row);
    }
  };

  for (const rawLine of lines) {
    const line = words(rawLine);
    if (line === '') continue;

    if (BEAVERHEAD_ACCLAMATION_RE.test(line)) {
      inAcclamationBlock = true;
    }

    const distMatch = BEAVERHEAD_DISTRICT_RE.exec(line);
    if (distMatch?.[1] !== undefined) {
      activeDistrict = words(distMatch[1]);
      // Check inline list on same line after `:` or `-` or `elected by acclimation:`
      const afterDist = line.slice(distMatch.index + distMatch[0].length);
      const inlineMatch =
        /(?::|[-–—]|to\s+seat|seating|elected(?:\s+by\s+accl[ai]mation)?)\s*(?<names>.+)$/iu.exec(
          afterDist,
        );
      if (inAcclamationBlock && inlineMatch?.groups?.['names'] !== undefined) {
        const cleanedNames = inlineMatch.groups['names']
          .replace(
            /\b(?:as\s+trustees?|by\s+accl[ai]mation|for\s+a\s+\d+[- ]year\s+term)\b.*$/iu,
            '',
          )
          .trim();
        for (const piece of cleanedNames.split(/\s*(?:,|;|\band\b)\s*/iu)) {
          if (piece.trim() !== '') {
            pushTrustee(activeDistrict, piece, line);
          }
        }
      }
      continue;
    }

    // Check inline sentence like "Jane Doe and John Smith were seated by acclimation to Dillon Rural Fire District."
    if (inAcclamationBlock && activeDistrict !== null) {
      if (
        /^(?:motion|moved|seconded|adjourn|new\s+business|old\s+business|public\s+comment)/iu.test(
          line,
        )
      ) {
        if (/^(?:adjourn|new\s+business|old\s+business|public\s+comment)/iu.test(line)) {
          inAcclamationBlock = false;
          activeDistrict = null;
        }
        continue;
      }
      const cleaned = line
        .replace(/^[-*•]\s*/u, '')
        .replace(
          /\s*[-–—:,]\s*(?:trustee|board\s+member|director|3[- ]year\s+term|4[- ]year\s+term).*$/iu,
          '',
        )
        .trim();
      if (cleaned !== '' && cleaned.split(/\s+/u).length <= 4) {
        pushTrustee(activeDistrict, cleaned, `${activeDistrict}: ${line}`);
      }
    }
  }

  return rows;
}

// --- Prairie County & Daniels County, MT One-Page Elected Officials / Boards Parsers ------------

export const MT_PRAIRIE_MIN_EXPECTED_ROWS = 35;

const MT_CONTACT_SCRUB_RE =
  /(?:\S+@\S+|(?:\+?1[\s.-]?)?\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}|\bP\.?\s*O\.?\s*Box\s+[A-Za-z0-9-]+|\bMT\s+\d{5}(?:-\d{4})?\b)/giu;

const MT_APPOINTED_OR_STAFF_RE =
  /\b(?:appointed|associate|advisory|(?<!election\s+)administrator|coordinator|district\s+manager|secretary|office\s+manager|bookkeeper|staff|ex[- ]officio|vacant|vacancy|open\s+seat)\b/iu;

const MT_EXCLUDED_SECTION_RE =
  /\b(?:federal|state\s+(?:senate|house|representative|senator|legislat)|congress|u\.?s\.?\s+(?:senat|rep)|planning\s+board|zoning|weed|fair\s+board|library|museum|airport|tax\s+appeal|board\s+of\s+health|solid\s+waste|cemetery|mosquito|park\s+board|ambulance)\b/iu;

function scrubMtText(raw: string): string {
  return words(raw.replace(MT_CONTACT_SCRUB_RE, ' '));
}

type MtPrairieSection = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly defaultOffice: string;
  readonly bodyName: string | null;
  readonly termEndDay: '12-31' | '05-31';
};

function classifyMtPrairieSection(rawHeading: string): MtPrairieSection | 'excluded' | null {
  const h = scrubMtText(rawHeading)
    .replace(/[:–—-]+$/u, '')
    .trim();
  if (h === '' || h.length > 90) return null;
  if (MT_EXCLUDED_SECTION_RE.test(h)) return 'excluded';
  if (/\bconservation\s+district\b/iu.test(h)) {
    return {
      unitName: /\bprairie\b/iu.test(h) ? h : 'Prairie County Conservation District',
      unitKind: 'special_district',
      defaultOffice: 'Supervisor',
      bodyName: 'Board of Supervisors',
      termEndDay: '12-31',
    };
  }
  if (/\b(?:water\s+and\s+sewer|sewer)\s+(?:district|board)\b/iu.test(h)) {
    return {
      unitName: h.replace(/\s+board$/iu, ' District'),
      unitKind: 'special_district',
      defaultOffice: 'Director',
      bodyName: 'Board of Directors',
      termEndDay: '05-31',
    };
  }
  if (/\bhospital\s+(?:district|board)\b/iu.test(h)) {
    return {
      unitName: /\bprairie\b/iu.test(h)
        ? h.replace(/\s+board$/iu, ' District')
        : 'Prairie County Hospital District',
      unitKind: 'special_district',
      defaultOffice: 'Trustee',
      bodyName: 'Board of Trustees',
      termEndDay: '05-31',
    };
  }
  if (/\b(?:rural\s+)?fire\s+(?:protection\s+)?(?:district|board)\b/iu.test(h)) {
    return {
      unitName: h.replace(/\s+board$/iu, ' District'),
      unitKind: 'special_district',
      defaultOffice: 'Trustee',
      bodyName: 'Board of Trustees',
      termEndDay: '05-31',
    };
  }
  if (/\b(?:school\s+district|public\s+schools?|school\s+board)\b/iu.test(h)) {
    return {
      unitName: h.replace(/\s+board$/iu, ''),
      unitKind: 'school_district',
      defaultOffice: 'Trustee',
      bodyName: 'Board of Trustees',
      termEndDay: '05-31',
    };
  }
  if (/\b(?:town\s+of\s+terry|terry\s+town)\b/iu.test(h)) {
    return {
      unitName: 'Terry',
      unitKind: 'town',
      defaultOffice: 'Council Member',
      bodyName: 'Town Council',
      termEndDay: '12-31',
    };
  }
  if (
    /\b(?:county\s+commissioners?|county\s+(?:elected\s+)?officials?|county\s+officers?|prairie\s+county\s+(?:elected\s+)?officials?)\b/iu.test(
      h,
    )
  ) {
    return {
      unitName: 'Prairie County',
      unitKind: 'county',
      defaultOffice: /\bcommissioner\b/iu.test(h) ? 'County Commissioner' : 'County Official',
      bodyName: /\bcommissioner\b/iu.test(h) ? 'Board of County Commissioners' : null,
      termEndDay: '12-31',
    };
  }
  return null;
}

function extractMtExpiryYear(raw: string): number | null {
  const matches = [...raw.matchAll(/\b(20\d{2})\b/gu)].map((m) => Number(m[1]));
  if (matches.length === 0) return null;
  return matches[matches.length - 1] ?? null;
}

/**
 * Parses Prairie County, Montana's `/elected_officials` HTML page (`heading, office, name, year
 * of expiry`). Drops terms ending before the current year (`Number(readOn.slice(0, 4))`), skips
 * explicitly appointed/associate conservation supervisors, preserves merged offices held by one
 * person, and drops all personal contact data.
 */
export function parseMtPrairieElectedOfficialsHtml(
  html: string,
  opts: {
    readonly directory: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf: string | null;
  },
): readonly DirectoryRow[] {
  const $ = load(html);
  $('header, nav, footer, script, style').remove();

  const currentYear = Number(opts.readOn.slice(0, 4));
  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let currentSection: MtPrairieSection | null = null;
  let pendingOffice: string | null = null;

  const pushPrairieRow = (
    section: MtPrairieSection,
    officeRaw: string,
    nameRaw: string,
    expiryYear: number | null,
    quoteRaw: string,
  ): void => {
    if (expiryYear !== null && Number.isFinite(currentYear) && expiryYear < currentYear) return;
    if (MT_APPOINTED_OR_STAFF_RE.test(officeRaw) || MT_APPOINTED_OR_STAFF_RE.test(nameRaw)) return;

    const cleanOffice = scrubMtText(officeRaw) || section.defaultOffice;
    const roleMatch =
      /(?:,\s*|\s*\(|\s*[-–—]\s*)(Chair(?:man|woman|person)?|Vice[- ]?Chair|President|Mayor)\)?$/iu.exec(
        nameRaw,
      );
    const role = roleMatch?.[1] !== undefined ? words(roleMatch[1]) : null;
    const cleanedName = scrubMtText(
      nameRaw
        .replace(
          /(?:,\s*|\s*\(|\s*[-–—]\s*)(?:Chair(?:man|woman|person)?|Vice[- ]?Chair|President|Mayor)\)?$/iu,
          '',
        )
        .replace(/\b(?:term\s+expires?|exp(?:ires?)?)\b.*$/iu, '')
        .replace(/\b\d{1,2}\/\d{1,2}\/20\d{2}\b/gu, '')
        .replace(/\b20\d{2}\b/gu, ''),
    );
    const holder = cleanHolder(cleanedName);
    if (holder === null) return;

    const termEnd = expiryYear !== null ? `${String(expiryYear)}-${section.termEndDay}` : null;
    const dedupeKey = `${section.unitName.toLowerCase()}|${cleanOffice.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const isCommissioner = /\bcommissioner\b/iu.test(cleanOffice);
    const row = directoryRow({
      directory: opts.directory,
      unit: {
        state: 'MT',
        kind: section.unitKind,
        name: section.unitName,
        county: 'Prairie County',
      },
      officeTitle: cleanOffice,
      bodyName: isCommissioner ? 'Board of County Commissioners' : section.bodyName,
      seat:
        /\b(?:district|dist\.?|ward|pos(?:ition)?)\s*#?\s*\d+\b/iu.exec(cleanOffice)?.[0] ?? null,
      holder,
      role,
      termEnd,
      selection: 'elected',
      readOn: opts.readOn,
      asOf: opts.asOf,
      sourceUrl: opts.sourceUrl,
      quote: scrubMtText(quoteRaw).slice(0, 220),
    });
    if (!rowCarriesContact(row)) rows.push(row);
  };

  const root = $('main, article, .entry-content, #content, body').first();
  root.find('h1, h2, h3, h4, h5, table, p, li').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    if ((tag === 'p' || tag === 'li') && $(el).closest('table').length > 0) return;

    if (tag === 'table') {
      $(el)
        .find('tr')
        .each((__, tr) => {
          const cells = $(tr)
            .children('th, td')
            .toArray()
            .map((cell) => scrubMtText($(cell).text()));
          const nonEmpty = cells.filter((c) => c !== '');
          if (nonEmpty.length === 0) return;
          if (nonEmpty.length === 1) {
            const sec = classifyMtPrairieSection(nonEmpty[0] ?? '');
            if (sec === 'excluded') {
              currentSection = null;
              pendingOffice = null;
            } else if (sec !== null) {
              currentSection = sec;
              pendingOffice = null;
            }
            return;
          }
          if (
            /^(?:office|position|title|board)$/iu.test(cells[0] ?? '') &&
            /^(?:name|official|member|incumbent)$/iu.test(cells[1] ?? '')
          ) {
            return;
          }
          if (currentSection === null) return;
          const officeCell = cells[0] ?? '';
          const nameCell = cells[1] ?? '';
          const yearCell = cells.slice(2).join(' ') || `${officeCell} ${nameCell}`;
          const expiryYear = extractMtExpiryYear(yearCell);
          pushPrairieRow(
            currentSection,
            officeCell,
            nameCell,
            expiryYear,
            `${currentSection.unitName} | ${officeCell} | ${nameCell}${expiryYear ? ` | ${String(expiryYear)}` : ''}`,
          );
        });
      return;
    }

    const text = scrubMtText($(el).text());
    if (text === '') return;

    const sec = classifyMtPrairieSection(text);
    if (sec === 'excluded') {
      currentSection = null;
      pendingOffice = null;
      return;
    }
    if (sec !== null) {
      currentSection = sec;
      pendingOffice = null;
      return;
    }

    if (currentSection === null || tag.startsWith('h')) return;

    // Inline pattern: "Office: Name (2028)" or "Office - Name - 2028"
    const colon = /^([^:]{2,70}):\s*(.+)$/u.exec(text);
    if (colon?.[1] !== undefined && colon[2] !== undefined) {
      const expiryYear = extractMtExpiryYear(colon[2]);
      pushPrairieRow(
        currentSection,
        colon[1],
        colon[2],
        expiryYear,
        `${currentSection.unitName} | ${text}`,
      );
      pendingOffice = null;
      return;
    }

    const dashParts = text.split(/\s+[–—-]\s+/u).map((s) => words(s));
    if (dashParts.length >= 2) {
      const expiryYear = extractMtExpiryYear(text);
      const first = dashParts[0] ?? '';
      const second = dashParts[1] ?? '';
      // Distinguish "Office - Name - 2028" vs "Name - 2028"
      if (
        dashParts.length >= 3 ||
        (extractMtExpiryYear(second) === null && cleanHolder(first) === null)
      ) {
        pushPrairieRow(
          currentSection,
          first,
          dashParts.slice(1).join(' '),
          expiryYear,
          `${currentSection.unitName} | ${text}`,
        );
        pendingOffice = null;
        return;
      }
      pushPrairieRow(
        currentSection,
        pendingOffice ?? currentSection.defaultOffice,
        first,
        expiryYear,
        `${currentSection.unitName} | ${text}`,
      );
      return;
    }

    const expiryYear = extractMtExpiryYear(text);
    if (expiryYear !== null) {
      pushPrairieRow(
        currentSection,
        pendingOffice ?? currentSection.defaultOffice,
        text,
        expiryYear,
        `${currentSection.unitName} | ${text}`,
      );
      return;
    }

    if (cleanHolder(text) === null && text.length <= 65) {
      pendingOffice = text;
    } else {
      pushPrairieRow(
        currentSection,
        pendingOffice ?? currentSection.defaultOffice,
        text,
        null,
        `${currentSection.unitName} | ${text}`,
      );
    }
  });

  return cleanRows(rows).rows;
}

type MtDanielsAllowedBoard = {
  readonly unitName: string;
  readonly unitKind: DirectoryUnitKind;
  readonly officeTitle: string;
  readonly bodyName: string;
};

function classifyMtDanielsBoardHeading(
  rawHeading: string,
): MtDanielsAllowedBoard | 'excluded' | null {
  const h = scrubMtText(rawHeading)
    .replace(/[:–—-]+$/u, '')
    .trim();
  if (h === '' || h.length > 90) return null;
  if (/\b(?:county\s+)?commissioners?\b/iu.test(h) && !MT_APPOINTED_OR_STAFF_RE.test(h)) {
    return {
      unitName: 'Daniels County',
      unitKind: 'county',
      officeTitle: 'County Commissioner',
      bodyName: 'Board of County Commissioners',
    };
  }
  if (/\bconservation\s+district\b/iu.test(h)) {
    return {
      unitName: 'Daniels County Conservation District',
      unitKind: 'special_district',
      officeTitle: 'Supervisor',
      bodyName: 'Board of Supervisors',
    };
  }
  if (/\bhospital\s+(?:district|board)\b|\bdaniels\s+memorial\b/iu.test(h)) {
    return {
      unitName: 'Daniels County Hospital District',
      unitKind: 'special_district',
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
    };
  }
  if (/\bpeerless\b.*\bfire\b|\bfire\b.*\bpeerless\b/iu.test(h)) {
    return {
      unitName: 'Peerless Rural Fire District',
      unitKind: 'special_district',
      officeTitle: 'Trustee',
      bodyName: 'Board of Trustees',
    };
  }
  // Any other board heading closes the active allowlisted board so unrelated boards never leak in.
  if (
    /\b(?:board|commission|committee|district|authority|council|trustees?|fire|weed|fair|library|museum|airport|planning|zoning|cemetery|health|ambulance|tax\s+appeal)\b/iu.test(
      h,
    )
  ) {
    return 'excluded';
  }
  return null;
}

/**
 * Parses Daniels County, Montana's `/county-boards` HTML page, strictly taking ONLY:
 * 1. County Commissioners
 * 2. Conservation District
 * 3. Hospital District
 * 4. Peerless Rural Fire District
 * All other boards, appointed/associate members, staff, and contact details are excluded.
 */
export function parseMtDanielsCountyBoardsHtml(
  html: string,
  opts: {
    readonly directory: string;
    readonly sourceUrl: string;
    readonly readOn: string;
    readonly asOf: string | null;
  },
): readonly DirectoryRow[] {
  const $ = load(html);
  $('header, nav, footer, script, style').remove();

  const rows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let activeBoard: MtDanielsAllowedBoard | null = null;

  const pushDanielsMember = (board: MtDanielsAllowedBoard, rawPiece: string): void => {
    const piece = scrubMtText(rawPiece);
    if (piece === '' || MT_APPOINTED_OR_STAFF_RE.test(piece)) return;
    const roleMatch =
      /(?:,\s*|\s*\(|\s*[-–—]\s*)(Chair(?:man|woman|person)?|Vice[- ]?Chair|President|Secretary|Treasurer)\)?$/iu.exec(
        piece,
      );
    const role = roleMatch?.[1] !== undefined ? words(roleMatch[1]) : null;
    const cleanName = words(
      piece
        .replace(/^[-*•]\s*/u, '')
        .replace(
          /^(?:District\s+\d+\s*[-–—:]\s*|Commissioner\s*[-–—:]\s*|Supervisor\s*[-–—:]\s*|Trustee\s*[-–—:]\s*)/iu,
          '',
        )
        .replace(
          /(?:,\s*|\s*\(|\s*[-–—]\s*)(?:Chair(?:man|woman|person)?|Vice[- ]?Chair|President|Secretary|Treasurer)\)?$/iu,
          '',
        ),
    );
    const holder = cleanHolder(cleanName);
    if (holder === null) return;
    const dedupeKey = `${board.unitName.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupeKey)) return;
    seen.add(dedupeKey);

    const row = directoryRow({
      directory: opts.directory,
      unit: {
        state: 'MT',
        kind: board.unitKind,
        name: board.unitName,
        county: 'Daniels County',
      },
      officeTitle: board.officeTitle,
      bodyName: board.bodyName,
      seat: /\b(?:district|dist\.?)\s*#?\s*(\d+)\b/iu.exec(piece)?.[0] ?? null,
      holder,
      role,
      termEnd: null,
      selection: 'elected',
      readOn: opts.readOn,
      asOf: opts.asOf,
      sourceUrl: opts.sourceUrl,
      quote: `${board.unitName} | ${board.officeTitle} | ${holder.full}`,
    });
    if (!rowCarriesContact(row)) rows.push(row);
  };

  const root = $('main, article, .entry-content, #content, body').first();
  root.find('h1, h2, h3, h4, h5, dt, th, p, li, td, dd').each((_, el) => {
    const tag = el.tagName.toLowerCase();
    // Split `<br>` tags inside `<p>` or `<td>` into separate member lines.
    const htmlChunk = $(el).html() ?? '';
    const lineParts = htmlChunk
      .split(/<br\s*\/?>/iu)
      .map((frag) => scrubMtText(load(`<div>${frag}</div>`).text()))
      .filter((s) => s !== '');
    if (lineParts.length === 0) return;

    for (const part of lineParts) {
      const boardMatch = classifyMtDanielsBoardHeading(part);
      if (boardMatch === 'excluded') {
        activeBoard = null;
        continue;
      }
      if (boardMatch !== null) {
        activeBoard = boardMatch;
        continue;
      }
      if (tag === 'h1' || tag === 'h2' || tag === 'h3' || tag === 'h4' || tag === 'h5') {
        activeBoard = null;
        continue;
      }
      if (activeBoard === null) continue;
      if (
        /\b(?:meets?|meeting|monday|tuesday|wednesday|thursday|friday|courthouse|p\.?o\.?\s*box)\b/iu.test(
          part,
        )
      ) {
        continue;
      }
      for (const piece of part.split(
        /\s*;\s*|\s*,(?!\s*(?:Chair(?:man|woman|person)?|Vice[- ]?Chair|President|Secretary|Treasurer|Jr\.?|Sr\.?|II|III|IV)\b)\s*/iu,
      )) {
        pushDanielsMember(activeBoard, piece);
      }
    }
  });

  return cleanRows(rows).rows;
}
