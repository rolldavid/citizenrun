// The independent seat inventory reconciled against the templates' match traces.
export { COLLISION_CODES, auditTemplate, unusedSelectors } from './audit.ts';
export type { TemplateFinding, TemplateFindingCode } from './audit.ts';
export { reconcile } from './reconcile.ts';
export type {
  CollisionCode,
  CollisionRow,
  Disposition,
  DispositionCode,
  ExceptionCode,
  ExceptionRow,
  ReconcileInput,
  Reconciliation,
  UnmeasuredCell,
} from './reconcile.ts';
export { REPORT_FILES, compactTrace, reportFiles, reportSummary } from './report.ts';
export { drawSample, precision, stratumOf, wilson } from './sample.ts';
export type { FrameUnit, Sample, SampleOptions, SamplePick, ReviewVerdict } from './sample.ts';
export * from './schema.ts';
export { DENSITY_EDGES, SIZE_EDGES, densityBand, sizeBand } from './strata.ts';
export { traceUnit } from './trace.ts';
export type { SelectorTrace, UnitOutcome, UnitTrace } from './trace.ts';
