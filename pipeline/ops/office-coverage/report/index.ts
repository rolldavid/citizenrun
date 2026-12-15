// The office-coverage report: one pinned edition measured state by state against the catalog.
export { InputIncomplete } from './reader.ts';
export { compareReports, incomparable, seatChange } from './compare.ts';
export { measureScope } from './measure.ts';
export type { MeasureContext, Measured, ScopeRows } from './measure.ts';
export { reportIdOf, reportKeys, reportPrefix } from './keys.ts';
export {
  DEFERRED,
  EditionIncompatible,
  UNSUPPORTED_JOINS,
  catalogDigest,
  officeCoverageLines,
  runOfficeCoverageReport,
} from './run.ts';
export type { KindRequest, OfficeCoverageOptions, OfficeCoverageResult } from './run.ts';
export * from './schema.ts';
