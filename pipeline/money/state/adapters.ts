// The registry of state funding adapters (PIPE-money-state): one entry per adapter, the pilots in
// the order wa-pdc, tx-tec, va-elect, nc-sbe-cf, la-ethics, then every later state adapter in
// ascending order of state code, then the local scopes' entries by scope code. Two entries for one
// scope, or an entry whose id is not `<st>-<agency>` for its own state, fail at load.
import { arSosEntry } from '../../sources/states/ar-sos.ts';
import { azSosEntry } from '../../sources/states/az-sos.ts';
import { caCalaccessEntry } from '../../sources/states/ca-calaccess.ts';
import {
  parseOaklandF460Rows,
  parseSfF460SummaryRows,
  readOaklandF460Summaries,
  readSfF460Summaries,
} from '../../sources/states/ca-f460-summary.ts';
import { caLaethicsEntry } from '../../sources/states/ca-laethics.ts';
import { caSfethicsEntry } from '../../sources/states/ca-sfethics.ts';
import {
  parseCivixCandidateSummary,
  parseCivixSiteReports,
  readCoAurFiledReports,
  readNmAbqFiledReports,
} from '../../sources/states/civix-cfis-local.ts';
import { coTracerEntry, readCoTracerRaceSummaries } from '../../sources/states/co-tracer.ts';
import { ctSeecEntry } from '../../sources/states/ct-seec.ts';
import { dcOcfEntry } from '../../sources/states/dc-ocf.ts';
import { fetchFlDosWaiverMarks, parseFlDosWaiverMarks } from '../../sources/states/fl-dos-cf.ts';
import { gaEthicsEntry } from '../../sources/states/ga-ethics.ts';
import { hiCscEntry } from '../../sources/states/hi-csc.ts';
import { iaEcdbEntry } from '../../sources/states/ia-ecdb.ts';
import { idSosEntry } from '../../sources/states/id-sos.ts';
import { parseIlSbeBulkTables, readIlSbeFiledReports } from '../../sources/states/il-sbe-cf.ts';
import { ksSosEntry } from '../../sources/states/ks-sos.ts';
import {
  fetchKyKrefExemptionMarks,
  kyKrefEntry,
  parseKyKrefExemptionMarks,
} from '../../sources/states/ky-kref.ts';
import { laEthicsEntry } from '../../sources/states/la-ethics.ts';
import { maOcpfEntry } from '../../sources/states/ma-ocpf.ts';
import { mdSbeEntry } from '../../sources/states/md-sbe.ts';
import { parseMeSummaryCsv, readMeFiledReports } from '../../sources/finance/me-summary.ts';
import { miBoeEntry } from '../../sources/states/mi-boe.ts';
import { mnCfbEntry } from '../../sources/states/mn-cfb.ts';
import {
  buildMnMspFiledReport,
  parseMnMspCandidates,
  parseMnMspCycles,
  readMnMspFiledReports,
} from '../../sources/states/mn-msp-cf.ts';
import {
  fetchMtCoppThresholdMarks,
  parseMtCoppThresholdMarks,
} from '../../sources/states/mt-copp.ts';
import {
  ncSbeCfEntry,
  parseNcThresholdCertificates,
  readNcFiledReports,
} from '../../sources/states/nc-sbe-cf.ts';
import {
  parseNdStatementPdfText,
  readNdFiledStatements,
} from '../../sources/states/nd-sos-statements.ts';
import { ndSosEntry } from '../../sources/states/nd-sos.ts';
import { parseNeRaceCsv, readNeFiledReports } from '../../sources/finance/ne-summary.ts';
import {
  parseNmCandidateFilings,
  parseNmCandidateSummary,
  parseNmCandidatesPage,
  readNmFiledReports,
} from '../../sources/finance/nm-summary.ts';
import {
  parseNjEntityFilingRecords,
  parseNjReportPdfText,
  readNjElecFilings,
} from '../../sources/states/nj-elec-filings.ts';
import { njElecEntry } from '../../sources/states/nj-elec.ts';
import { nyBoeEntry } from '../../sources/states/ny-boe.ts';
import {
  parseNycOpenSummaryRows,
  readNycOpenSummaries,
} from '../../sources/states/ny-nyccfb-summary.ts';
import { nyNyccfbEntry } from '../../sources/states/ny-nyccfb.ts';
import {
  parseOkLocalPublicFilings,
  readOkLocalFiledReports,
} from '../../sources/states/ok-local-cf.ts';
import {
  computePaCommitteeCashSummaries,
  readPaComputedCashArchive,
} from '../../sources/states/pa-dos-cash.ts';
import { paDosEntry } from '../../sources/states/pa-dos.ts';
import { parsePrOcePublishedGifts, readPrOcePublishedGifts } from '../../sources/states/pr-oce.ts';
import { scEthicsEntry } from '../../sources/states/sc-ethics.ts';
import {
  parseSdCommitteesPage,
  parseSdFilingRecord,
  readSdFiledReports,
} from '../../sources/finance/sd-summary.ts';
import { parseTnReportSummary, readTnFiledReports } from '../../sources/states/tn-tncamp.ts';
import { txTecEntry } from '../../sources/states/tx-tec.ts';
import { utLtgovEntry } from '../../sources/states/ut-ltgov.ts';
import { vaElectEntry } from '../../sources/states/va-elect.ts';
import { vtSosEntry } from '../../sources/states/vt-sos.ts';
import {
  parseWaC4FiledReports,
  parseWaMiniReportingMarks,
  waPdcEntry,
} from '../../sources/states/wa-pdc.ts';
import { wiEthicsEntry } from '../../sources/states/wi-ethics.ts';
import { wvSosEntry } from '../../sources/states/wv-sos.ts';
import { wySosEntry } from '../../sources/states/wy-sos.ts';
import { austinCfEntry, dallasCfEntry } from '../city-portals.ts';
import { LOCAL_SCOPE_PATTERN } from './local.ts';
import { STATE_ADAPTER_ID_PATTERN } from './types.ts';
import type { StateAdapterEntry } from './types.ts';

/** The entry's money scope: its own `scope`, else its state. */
export function adapterScope(entry: Pick<StateAdapterEntry, 'state' | 'scope'>): string {
  return entry.scope ?? entry.state;
}

/** Two registry entries name one scope. */
export class DuplicateStateAdapterError extends Error {
  override readonly name = 'DuplicateStateAdapterError';
  readonly reason = 'duplicate_state_adapter';

  constructor(state: string) {
    super(`duplicate_state_adapter: ${state}`);
  }
}

/**
 * Throws DuplicateStateAdapterError when two entries name one scope; a state's entry and a local
 * scope's entry of the same state are two scopes.
 */
export function assertOneAdapterPerState(adapters: readonly StateAdapterEntry[]): void {
  const seen = new Set<string>();
  for (const entry of adapters) {
    const scope = adapterScope(entry);
    if (seen.has(scope)) {
      throw new DuplicateStateAdapterError(scope);
    }
    seen.add(scope);
  }
}

/** A registry entry whose id is not `<st>-<agency>` with its own state's code in lower case. */
export class BadStateAdapterIdError extends Error {
  override readonly name = 'BadStateAdapterIdError';
  readonly reason = 'bad_adapter_id';

  constructor(state: string) {
    super(`bad_adapter_id: ${state}`);
  }
}

/**
 * Throws BadStateAdapterIdError for an entry whose id fails STATE_ADAPTER_ID_PATTERN, whose first
 * two letters are not its state in lower case, or whose scope is neither its state nor a local
 * scope `<ST>-<LOCAL>` of it; DuplicateStateAdapterError for two entries of one scope.
 */
export function assertAdapterRegistry(adapters: readonly StateAdapterEntry[]): void {
  for (const entry of adapters) {
    const scope = adapterScope(entry);
    if (
      !STATE_ADAPTER_ID_PATTERN.test(entry.id) ||
      entry.id.slice(0, 2) !== entry.state.toLowerCase() ||
      (scope !== entry.state &&
        !(LOCAL_SCOPE_PATTERN.test(scope) && scope.startsWith(`${entry.state}-`)))
    ) {
      throw new BadStateAdapterIdError(scope);
    }
  }
  assertOneAdapterPerState(adapters);
}

/**
 * Registered in this order: wa-pdc, then tx-tec, va-elect, nc-sbe-cf, la-ethics, then every later
 * state adapter in ascending order of state code (the District of Columbia's among them), then the
 * local scopes' entries in ascending order of scope code.
 */
export const STATE_ADAPTERS: readonly StateAdapterEntry[] = [
  waPdcEntry,
  txTecEntry,
  vaElectEntry,
  ncSbeCfEntry,
  laEthicsEntry,
  arSosEntry,
  azSosEntry,
  caCalaccessEntry,
  coTracerEntry,
  ctSeecEntry,
  dcOcfEntry,
  gaEthicsEntry,
  hiCscEntry,
  iaEcdbEntry,
  idSosEntry,
  ksSosEntry,
  kyKrefEntry,
  maOcpfEntry,
  mdSbeEntry,
  miBoeEntry,
  mnCfbEntry,
  ndSosEntry,
  njElecEntry,
  nyBoeEntry,
  paDosEntry,
  scEthicsEntry,
  utLtgovEntry,
  vtSosEntry,
  wiEthicsEntry,
  wvSosEntry,
  wySosEntry,
  caLaethicsEntry,
  caSfethicsEntry,
  nyNyccfbEntry,
  austinCfEntry,
  dallasCfEntry,
];

assertAdapterRegistry(STATE_ADAPTERS);

/** The scope's registered adapter (a state's or a local scope's), or null when it has none. */
export function stateAdapterFor(
  scope: string,
  adapters: readonly StateAdapterEntry[] = STATE_ADAPTERS,
): StateAdapterEntry | null {
  assertOneAdapterPerState(adapters);
  return adapters.find((entry) => adapterScope(entry) === scope) ?? null;
}

/**
 * Registry of state registers' per-person no-report mark parsers and readers (DN-231):
 * KY KREF exemption (with >$5,000 hold), MT COPP <$500 affidavit, WA PDC mini reporting,
 * NC SBE Certificate of Threshold, FL DOS `W` waiver, and NJ ELEC A-1/A-2 under-limit declarations.
 */
export const STATE_NO_REPORT_MARK_READERS = Object.freeze({
  KY: { parse: parseKyKrefExemptionMarks, fetch: fetchKyKrefExemptionMarks },
  MT: { parse: parseMtCoppThresholdMarks, fetch: fetchMtCoppThresholdMarks },
  WA: { parse: parseWaMiniReportingMarks },
  NC: { parse: parseNcThresholdCertificates },
  FL: { parse: parseFlDosWaiverMarks, fetch: fetchFlDosWaiverMarks },
  NJ: { parse: parseNjEntityFilingRecords, read: readNjElecFilings },
});

/**
 * Registry of standalone published-gifts readers that report strictly labeled `published_gifts`
 * aggregates (never `total_raised` or `cash_on_hand`) with zero private donor PII retention.
 */
export const STATE_PUBLISHED_GIFT_READERS = Object.freeze({
  PR: { read: readPrOcePublishedGifts, parse: parsePrOcePublishedGifts },
});

/**
 * Registry of standalone filed-report and open summary readers for state and city campaign
 * finance portals.
 */
export const STATE_FILED_REPORT_READERS = Object.freeze({
  NC: { read: readNcFiledReports },
  TN: { read: readTnFiledReports, parseSummary: parseTnReportSummary },
  CO: { read: readCoTracerRaceSummaries },
  WA: { parseC4: parseWaC4FiledReports },
  NJ: {
    read: readNjElecFilings,
    parseCsv: parseNjEntityFilingRecords,
    parsePdf: parseNjReportPdfText,
  },
  IL: { read: readIlSbeFiledReports, parseBulk: parseIlSbeBulkTables },
  ME: { read: readMeFiledReports, parseCsv: parseMeSummaryCsv },
  ND: { read: readNdFiledStatements, parsePdf: parseNdStatementPdfText },
  NE: { read: readNeFiledReports, parseCsv: parseNeRaceCsv },
  NM: {
    read: readNmFiledReports,
    parseCandidates: parseNmCandidatesPage,
    parseSummary: parseNmCandidateSummary,
    parseFilings: parseNmCandidateFilings,
  },
  PA: { read: readPaComputedCashArchive, computeCash: computePaCommitteeCashSummaries },
  SD: {
    read: readSdFiledReports,
    parseCommittees: parseSdCommitteesPage,
    parseRecord: parseSdFilingRecord,
  },
  'CA-SF': { read: readSfF460Summaries, parse: parseSfF460SummaryRows },
  'CA-OAK': { read: readOaklandF460Summaries, parse: parseOaklandF460Rows },
  'CO-AUR': {
    read: readCoAurFiledReports,
    parseReports: parseCivixSiteReports,
    parseSummary: parseCivixCandidateSummary,
  },
  'MN-MSP': {
    read: readMnMspFiledReports,
    parseCycles: parseMnMspCycles,
    parseCandidates: parseMnMspCandidates,
    buildReport: buildMnMspFiledReport,
  },
  'NM-ABQ': {
    read: readNmAbqFiledReports,
    parseReports: parseCivixSiteReports,
    parseSummary: parseCivixCandidateSummary,
  },
  'NY-NYC': { read: readNycOpenSummaries, parse: parseNycOpenSummaryRows },
  'OK-LOCAL': { read: readOkLocalFiledReports, parse: parseOkLocalPublicFilings },
});
