// The registered filing adapters, sorted by id in byte order. A source is registered once its
// adapter has been built and tested on a real list; a source left with no list is not. A list
// with a reviewed configuration under data/filings/table-adapters/ is registered by that file
// alone (the configured table adapter), through `loadFilingRegistry`. The notice adapters of the
// fragmented states (8.8) read stage 6's candidates file, not a list of their own.
import type { Fetcher } from '../../lib/fetch/types.ts';
import type { FilingAdapter } from '../types.ts';
import { akApocRegistrations } from './ak-apoc-registrations/adapter.ts';
import { akElections } from './ak-elections/adapter.ts';
import { alFcpaFinance } from './al-fcpa-finance/adapter.ts';
import { arSosFinance } from './ar-sos-finance/adapter.ts';
import { caSos } from './ca-sos/adapter.ts';
import { coDenverCandidates } from './co-denver/adapter.ts';
import { coSos } from './co-sos/adapter.ts';
import { coTracerCandidates } from './co-tracer-candidates/adapter.ts';
import { CRAWL_NOTICE_ADAPTERS } from './crawl-notices/adapter.ts';
import type { ClassCState } from './crawl-notices/adapter.ts';
import { ctSeecFinance } from './ct-seec-finance/adapter.ts';
import { dcBoeAnc } from './dc-boe-anc/adapter.ts';
import { dcBoeGeneral } from './dc-boe-general/adapter.ts';
import { dcBoeSpecial2027 } from './dc-boe-special-2027/adapter.ts';
import {
  deElectionsGeneral,
  deElectionsPrimary,
  deElectionsSchoolBoard,
} from './de-elections/adapter.ts';
import { fecAdapter } from './fec/adapter.ts';
import { fecF2Adapter } from './fec-f2/adapter.ts';
import { flElections } from './fl-elections/adapter.ts';
import { gaFultonQualifying } from './ga-fulton-qualifying/adapter.ts';
import { hiCscFinance } from './hi-csc-finance/adapter.ts';
import { hiHonolulu2027 } from './hi-honolulu-2027/adapter.ts';
import { iaEcdbFinance } from './ia-ecdb-finance/adapter.ts';
import { idSos } from './id-sos/adapter.ts';
import { idSunshineCandidates } from './id-sunshine-candidates/adapter.ts';
import { ilCounty2027 } from './il-county-2027/adapter.ts';
import { ilSbeFinance } from './il-sbe-finance/adapter.ts';
import { inCan17 } from './in-can17/adapter.ts';
import { inSos } from './in-sos/adapter.ts';
import { ksSos } from './ks-sos/adapter.ts';
import { kySos } from './ky-sos/adapter.ts';
import { kySosStatewide } from './ky-sos-statewide/adapter.ts';
import { laParish } from './la-parish/adapter.ts';
import { laSos } from './la-sos/adapter.ts';
import { maOcpfFinance } from './ma-ocpf-finance/adapter.ts';
import { mdSbeLocal } from './md-sbe-local/adapter.ts';
import { mdSbeStatewide } from './md-sbe-statewide/adapter.ts';
import { meEthicsFinance } from './me-ethics-finance/adapter.ts';
import { meLimington2027, mePenobscot2027 } from './me-town-filings-2027/adapter.ts';
import { mnCfbFinance } from './mn-cfb-finance/adapter.ts';
import { moCountyFilings } from './mo-county-filings/adapter.ts';
import { moJacksonIndependence2027 } from './mo-independence/adapter.ts';
import { moScottSikeston2027 } from './mo-sikeston/adapter.ts';
import { moSos } from './mo-sos/adapter.ts';
import { moSpringfield2027 } from './mo-springfield-2027/adapter.ts';
import { moStLouis2027 } from './mo-st-louis-2027/adapter.ts';
import { moWildwood2027 } from './mo-wildwood-2027/adapter.ts';
import { mtSchool2027 } from './mt-school-2027/adapter.ts';
import { mtSos } from './mt-sos/adapter.ts';
import { ncSbe } from './nc-sbe/adapter.ts';
import { ndSos } from './nd-sos/adapter.ts';
import { neSos } from './ne-sos/adapter.ts';
import { nhSos } from './nh-sos/adapter.ts';
import { nhTownFilings2027, vtTownFilings2027 } from './nh-vt-town-2027/adapter.ts';
import { njSos } from './nj-sos/adapter.ts';
import { nmSos } from './nm-sos/adapter.ts';
import { nvClarkCandidates } from './nv-clark-candidates/adapter.ts';
import { nvWashoe } from './nv-washoe/adapter.ts';
import { nyBoeFinance } from './ny-boe-finance/adapter.ts';
import { nyOnondagaPetitions } from './ny-onondaga-petitions/adapter.ts';
import { nycCfbCandidates } from './nyc-cfb-candidates/adapter.ts';
import { ohCnm } from './oh-cnm/adapter.ts';
import { okFilings } from './ok-filings/adapter.ts';
import { okSbe } from './ok-sbe/adapter.ts';
import { paPhilaBoeCandidates } from './pa-phila-boe-candidates/adapter.ts';
import { riCfFinance } from './ri-cf-finance/adapter.ts';
import { makeTableAdapter } from './table/adapter.ts';
import { loadTableAdapterConfigs } from './table/config.ts';
import type { TableAdapterConfig } from './table/config.ts';
import { scEc } from './sc-ec/adapter.ts';
import { sdSos } from './sd-sos/adapter.ts';
import { tnSos } from './tn-sos/adapter.ts';
import { txCountyLocal } from './tx-county-local/adapter.ts';
import { txFinance } from './tx-finance/adapter.ts';
import { txSos } from './tx-sos/adapter.ts';
import { utLtgov } from './ut-ltgov/adapter.ts';
import { vaElections } from './va-elections/adapter.ts';
import { vtSos, vtSosPrimaryElection } from './vt-sos/adapter.ts';
import { waFinance } from './wa-finance/adapter.ts';
import { waSos } from './wa-sos/adapter.ts';
import { wiLocal2027 } from './wi-local-2027/adapter.ts';
import { wvSos } from './wv-sos/adapter.ts';
import { wySos, wySosPrimaryElection } from './wy-sos/adapter.ts';

/** The `<st>-notices` adapter of a class (c) state (8.8). */
function notices(state: ClassCState): FilingAdapter {
  const adapter = CRAWL_NOTICE_ADAPTERS.find((candidate) => candidate.state === state);
  if (adapter === undefined) {
    throw new Error(`no notice adapter for ${state}`);
  }
  return adapter;
}

/** The adapters with code of their own. */
export const FILING_ADAPTERS: readonly FilingAdapter[] = [
  akApocRegistrations,
  akElections,
  alFcpaFinance,
  arSosFinance,
  notices('AZ'),
  notices('CA'),
  caSos,
  coDenverCandidates,
  coSos,
  coTracerCandidates,
  notices('CT'),
  ctSeecFinance,
  dcBoeAnc,
  dcBoeGeneral,
  dcBoeSpecial2027,
  deElectionsGeneral,
  deElectionsPrimary,
  deElectionsSchoolBoard,
  fecAdapter,
  fecF2Adapter,
  flElections,
  notices('FL'),
  gaFultonQualifying,
  notices('GA'),
  hiCscFinance,
  hiHonolulu2027,
  iaEcdbFinance,
  idSos,
  idSunshineCandidates,
  ilCounty2027,
  notices('IL'),
  ilSbeFinance,
  inCan17,
  inSos,
  ksSos,
  kySos,
  kySosStatewide,
  laParish,
  laSos,
  maOcpfFinance,
  mdSbeLocal,
  mdSbeStatewide,
  meEthicsFinance,
  meLimington2027,
  mePenobscot2027,
  notices('MI'),
  mnCfbFinance,
  moCountyFilings,
  moJacksonIndependence2027,
  notices('MO'),
  moScottSikeston2027,
  moSos,
  moSpringfield2027,
  moStLouis2027,
  moWildwood2027,
  notices('MS'),
  mtSchool2027,
  mtSos,
  ncSbe,
  ndSos,
  neSos,
  nhSos,
  nhTownFilings2027,
  notices('NJ'),
  njSos,
  nmSos,
  nvClarkCandidates,
  nvWashoe,
  nyBoeFinance,
  nyOnondagaPetitions,
  nycCfbCandidates,
  ohCnm,
  notices('OH'),
  okFilings,
  okSbe,
  notices('PA'),
  paPhilaBoeCandidates,
  riCfFinance,
  scEc,
  sdSos,
  tnSos,
  txCountyLocal,
  txFinance,
  txSos,
  utLtgov,
  vaElections,
  vtSos,
  vtSosPrimaryElection,
  vtTownFilings2027,
  waFinance,
  waSos,
  wiLocal2027,
  notices('WI'),
  wvSos,
  wySos,
  wySosPrimaryElection,
];

/** The adapters that read a campaign-finance agency's candidate registrations (`finance_registration`). */
export const FINANCE_REGISTRATION_IDS: ReadonlySet<string> = new Set([
  'ak-apoc-registrations',
  'al-fcpa-finance',
  'ar-sos-finance',
  'co-tracer-candidates',
  'ct-seec-finance',
  'hi-csc-finance',
  'ia-ecdb-finance',
  'id-sunshine-candidates',
  'il-sbe-finance',
  'ma-ocpf-finance',
  'me-ethics-finance',
  'mn-cfb-finance',
  'ny-boe-finance',
  'nyc-cfb-candidates',
  'pa-phila-boe-candidates',
  'ri-cf-finance',
  'tx-finance',
  'wa-finance',
]);

/**
 * Opt-in, non-scheduled filing adapters that require an explicit caller or saved session
 * (for example when the upstream host refuses plain HTTP requests).
 */
export const OPT_IN_FILING_ADAPTERS: readonly FilingAdapter[] = [];

/** The registered adapter with this id, or null. */
export function adapterById(id: string): FilingAdapter | null {
  return FILING_ADAPTERS.find((adapter) => adapter.id === id) ?? null;
}

/** An opt-in, non-scheduled filing adapter with this id, or null. */
export function optInAdapterById(id: string): FilingAdapter | null {
  return OPT_IN_FILING_ADAPTERS.find((adapter) => adapter.id === id) ?? null;
}

/** Every adapter of a run: the coded ones and one per table configuration. */
export type FilingRegistry = {
  /** Sorted by id in byte order; ids are unique. */
  readonly adapters: readonly FilingAdapter[];
  /**
   * The jurisdiction of each county or city adapter: a table configuration's `jurisdiction_key`
   * when it is not the state's own. A statewide or national adapter has no entry.
   */
  readonly jurisdictions: ReadonlyMap<string, string>;
  /** The ids registered by a table configuration. */
  readonly tableIds: ReadonlySet<string>;
};

/** Two adapters with one id: a configuration named after a coded adapter, or two configurations of one source. */
export class DuplicateAdapterError extends Error {
  override readonly name = 'DuplicateAdapterError';
  readonly ids: readonly string[];

  constructor(ids: readonly string[]) {
    super(`filing adapter ids registered twice: ${ids.join(', ')}`);
    this.ids = ids;
  }
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a), Buffer.from(b));
}

/**
 * The registry of the coded adapters and one adapter per table configuration. Throws
 * DuplicateAdapterError when an id is registered twice.
 */
export function buildFilingRegistry(
  configs: readonly TableAdapterConfig[],
  deps: { readonly base?: readonly FilingAdapter[]; readonly fetcher?: Fetcher | null } = {},
): FilingRegistry {
  const base = deps.base ?? FILING_ADAPTERS;
  const tables = configs.map((config) =>
    makeTableAdapter(config, { fetcher: deps.fetcher ?? null }),
  );
  const adapters = [...base, ...tables].sort((a, b) => byteOrder(a.id, b.id));
  const seen = new Set<string>();
  const twice = new Set<string>();
  for (const adapter of adapters) {
    if (seen.has(adapter.id)) twice.add(adapter.id);
    seen.add(adapter.id);
  }
  if (twice.size > 0) {
    throw new DuplicateAdapterError([...twice].sort(byteOrder));
  }
  const jurisdictions = new Map<string, string>();
  for (const config of configs) {
    const key = config.jurisdiction_key;
    if (key !== null && key !== `state:${config.state}`) {
      jurisdictions.set(config.source, key);
    }
  }
  return {
    adapters,
    jurisdictions,
    tableIds: new Set(configs.map((config) => config.source)),
  };
}

/** The registry with every configuration under data/filings/table-adapters/ (or `dir`'s). */
export async function loadFilingRegistry(dir?: string): Promise<FilingRegistry> {
  return buildFilingRegistry(await loadTableAdapterConfigs(dir));
}

/** The registry of `adapters` alone, with no table configuration: for a caller that names its adapters. */
export function registryOf(adapters: readonly FilingAdapter[]): FilingRegistry {
  return buildFilingRegistry([], { base: adapters });
}
