// The field catalog of the office-coverage report: the projection's leaves, what each one is, and
// the requirements of a route, a tenure and a candidacy.
export { ATOM_COMPONENTS, leafPaths } from './leaf-paths.ts';
export type { Leaf, LeafKind, LeafRoot } from './leaf-paths.ts';
export {
  CATALOG_REVISION,
  PROJECTION_FAMILIES,
  PROJECTION_ROOTS,
  PROJECTION_SERVICES,
  SURFACES,
  projectionLeaves,
} from './projection.ts';
export type {
  ProjectionFamily,
  ProjectionLeaf,
  ProjectionRoot,
  ProjectionService,
  Surface,
} from './projection.ts';
export {
  APPLICABILITY,
  CATALOG_ENTRIES,
  COVERAGE_DIMENSIONS,
  EVIDENCE_POLICIES,
  KEY_GRAINS,
  LEAF_CLASSES,
  MISSING_STATES,
  OWNERS,
} from './entries.ts';
export type {
  Applicability,
  CatalogEntry,
  CoverageDimension,
  EvidencePolicy,
  KeyGrain,
  LeafClass,
  MissingState,
  Owner,
} from './entries.ts';
export { classifyLeaves, entryFreshness, matchRank, unmappedByFamily } from './classify.ts';
export type { Classification, ClassifiedLeaf, FamilyDebt } from './classify.ts';
export {
  buildManifest,
  isClean,
  manifestText,
  parseLine,
  plainPath,
  reconcileManifest,
} from './manifest.ts';
export type { ManifestDrift, ManifestLine, ProjectionManifest } from './manifest.ts';
export { REQUIREMENTS } from './requirements.ts';
export type { Alternative, Requirement } from './requirements.ts';
export {
  CELL_STATUSES,
  EVIDENCE_QUALITIES,
  evaluateCandidacy,
  evaluateOpportunity,
  evaluateRoute,
  evaluateTenure,
  proofOfMeta,
} from './evaluate.ts';
export type {
  Cell,
  CellStatus,
  EvidenceQuality,
  FilingMethod,
  Gate,
  OpportunityResult,
  Proof,
  RouteExtras,
  RouteOffice,
  RouteResult,
  TenureGates,
} from './evaluate.ts';
