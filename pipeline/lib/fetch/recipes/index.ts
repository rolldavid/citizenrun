// The known-good collection recipes as helpers over the fetcher (D-1005 item 1).
export {
  ASPNET_STATE_FIELDS,
  aspnetExport,
  exportFields,
  formBody,
  pageHasTarget,
  readAspnetForm,
} from './aspnet-export.ts';
export type {
  AspnetExportOptions,
  AspnetExportResult,
  AspnetExportVariant,
  AspnetForm,
  AspnetFormProblem,
} from './aspnet-export.ts';
export {
  CORPUS_LAW_HOST,
  CORPUS_LAW_MAX_BYTES,
  CORPUS_LAW_MCP_URL,
  CORPUS_LAW_PROTOCOL_VERSION,
  CORPUS_LAW_QUOTA_EXHAUSTED,
  CORPUS_LAW_RATE_LIMITED,
  CORPUS_LAW_RATE_WAIT_MS,
  answerMessage,
  createCorpusLawClient,
  nodeFromText,
  parseEventStream,
  statedInstant,
} from './corpus-law.ts';
export type {
  CorpusLawAnswer,
  CorpusLawClient,
  CorpusLawDeps,
  CorpusLawFailure,
  CorpusLawNode,
  CorpusLawSource,
  CorpusLawText,
  CorpusLawTool,
} from './corpus-law.ts';
export {
  CorpusLawLedgerSchema,
  ledgerMonth,
  readCorpusLawLedger,
  reserveCorpusLawCall,
} from './corpus-ledger.ts';
export type { CorpusLawLedger, Reservation } from './corpus-ledger.ts';
export { JSON_EXPORT_ACCEPT, jsonExport, readInMemory } from './json-export.ts';
export type { ExportSink, InMemoryAnswer, JsonExportOptions } from './json-export.ts';
export {
  MirrorRefusedError,
  WAYBACK_AVAILABLE_URL,
  WAYBACK_CDX_URL,
  WaybackIndexError,
  assertMirrorAllowed,
  captureFromAvailable,
  captureFromCdx,
  captureUrlOf,
  fetchCapture,
  findCapture,
  timestampToInstant,
  waybackProvenance,
} from './wayback.ts';
export type { MirrorRow, WaybackCapture, WaybackProvenance } from './wayback.ts';
