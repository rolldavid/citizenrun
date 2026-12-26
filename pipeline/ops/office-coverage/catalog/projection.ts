// The initial projection: the public response shapes a person reads to answer "can someone act on
// this seat today", by family. Only shared schemas are read; the pipeline imports no app code.
import {
  CandidacyViewSchema,
  CommitteeDetailSchema,
  CoverageSchema,
  DeclarationViewSchema,
  ExecutiveActionRowSchema,
  FieldMetaSchema,
  FormViewSchema,
  MapMetaSchema,
  MeasureDetailSchema,
  MoneyMethodSchema,
  MoneyRowSchema,
  OfficeDetailSchema,
  OfficeSummarySchema,
  PersonDetailSchema,
  PersonDocumentsSchema,
  PersonMoneySchema,
  PersonQuoteSchema,
  PersonRecordSchema,
  PersonServiceSchema,
  RecordCoverageSchema,
  RecordVoteRowSchema,
  RunPlanSchema,
  SearchResultSchema,
  TopicMoneyListSchema,
} from '@citizenrun/shared';
import type { z } from 'zod';
import { leafPaths } from './leaf-paths.ts';
import type { Leaf, LeafRoot } from './leaf-paths.ts';

/** The revision of the catalog: raised when an entry, a root or a requirement changes meaning. */
export const CATALOG_REVISION = 1;

/** The schema files a family's roots come from. */
export const PROJECTION_FAMILIES = [
  'explore',
  'civic',
  'run',
  'record',
  'funding',
  'field-meta',
] as const;
export type ProjectionFamily = (typeof PROJECTION_FAMILIES)[number];

/** Where a reader meets a root's values. */
export const SURFACES = [
  'explore',
  'search',
  'map',
  'office',
  'person',
  'run',
  'record',
  'funding',
] as const;
export type Surface = (typeof SURFACES)[number];

/** The service that projects a root, by its folder under the API's services. */
export const PROJECTION_SERVICES = [
  'offices',
  'people',
  'forms',
  'run',
  'records',
  'funding',
  'search',
  'map',
] as const;
export type ProjectionService = (typeof PROJECTION_SERVICES)[number];

/** One root of the projection. */
export type ProjectionRoot = LeafRoot & {
  readonly family: ProjectionFamily;
  readonly surfaces: readonly Surface[];
  readonly service: ProjectionService;
};

function root(
  name: string,
  schema: z.ZodType,
  family: ProjectionFamily,
  service: ProjectionService,
  surfaces: readonly Surface[],
): ProjectionRoot {
  return { name, schema, family, service, surfaces };
}

/** The roots of the initial projection, in a fixed order. */
export const PROJECTION_ROOTS: readonly ProjectionRoot[] = Object.freeze([
  root('OfficeSummary', OfficeSummarySchema, 'explore', 'offices', ['explore', 'map']),
  root('SearchResult', SearchResultSchema, 'explore', 'search', ['search']),
  root('MapMeta', MapMetaSchema, 'explore', 'map', ['map']),
  root('Coverage', CoverageSchema, 'explore', 'map', ['map']),
  root('OfficeDetail', OfficeDetailSchema, 'civic', 'offices', ['office']),
  root('PersonDetail', PersonDetailSchema, 'civic', 'people', ['person']),
  root('RunPlan', RunPlanSchema, 'run', 'run', ['run']),
  root('FormView', FormViewSchema, 'run', 'forms', ['run']),
  root('DeclarationView', DeclarationViewSchema, 'run', 'run', ['run']),
  root('PersonRecord', PersonRecordSchema, 'record', 'records', ['record']),
  root('RecordVoteRow', RecordVoteRowSchema, 'record', 'records', ['record']),
  root('MeasureDetail', MeasureDetailSchema, 'record', 'records', ['record']),
  root('PersonService', PersonServiceSchema, 'record', 'records', ['record']),
  root('ExecutiveActionRow', ExecutiveActionRowSchema, 'record', 'records', ['record', 'office']),
  root('PersonQuote', PersonQuoteSchema, 'record', 'records', ['record']),
  root('PersonDocuments', PersonDocumentsSchema, 'record', 'records', ['record']),
  root('RecordCoverage', RecordCoverageSchema, 'record', 'records', ['record']),
  root('PersonMoney', PersonMoneySchema, 'funding', 'funding', ['funding']),
  root('MoneyRow', MoneyRowSchema, 'funding', 'funding', ['funding']),
  root('CommitteeDetail', CommitteeDetailSchema, 'funding', 'funding', ['funding']),
  root('TopicMoneyList', TopicMoneyListSchema, 'funding', 'funding', ['funding']),
  root('MoneyMethod', MoneyMethodSchema, 'funding', 'funding', ['funding']),
  root('FieldMeta', FieldMetaSchema, 'field-meta', 'offices', ['office', 'person', 'run']),
]);

/** The bases no response sends as they stand: an office's page and a person's each extend this one. */
const NAMED_BASES: readonly z.ZodType[] = [CandidacyViewSchema];

/** A leaf with the family of its root. */
export type ProjectionLeaf = Leaf & { readonly family: ProjectionFamily };

/** Every leaf of the projection, root by root. */
export function projectionLeaves(
  roots: readonly ProjectionRoot[] = PROJECTION_ROOTS,
): ProjectionLeaf[] {
  const familyOf = new Map(roots.map((entry) => [entry.name, entry.family]));
  return leafPaths(roots, NAMED_BASES).map((leaf) => {
    const rootName = /^[A-Za-z0-9]+/.exec(leaf.path)?.[0] ?? '';
    const family = familyOf.get(rootName);
    if (family === undefined) {
      throw new Error(`leaf ${leaf.path} has no root in the projection`);
    }
    return { ...leaf, family };
  });
}
