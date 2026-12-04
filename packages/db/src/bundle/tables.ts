import {
  BDistrictFallbackSchema,
  BDistrictSchema,
  BElectionSchema,
  BFilingSchema,
  BFilingTrackSchema,
  BFormSchema,
  BGeometrySchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BOfficeholderSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BPowerPhrasesSchema,
  BResultSchema,
  BSearchSynonymSchema,
  BZipCentroidSchema,
  LOADER_SCHEMA_REVISION,
  filesOfRevision,
} from '@citizenrun/shared';
import type { BundleFileName, CivicTable } from '@citizenrun/shared';
import type { z } from 'zod';

/** PIPE-loader's staging order of every full-bundle file. */
const STAGING_ORDER = [
  'jurisdictions',
  'districts',
  'district_fallbacks',
  'offices',
  'office_powers',
  'elections',
  'filing_tracks',
  'results',
  'people',
  'person_aliases',
  'given_name_aliases',
  'officeholders',
  'power_phrases',
  'search_synonyms',
  'forms',
] as const satisfies readonly BundleFileName[];

/** The revision whose files the loader stages: forms one revision before the writer may emit them (the writer's rule binds the writer only). */
export const STAGED_FILES_REVISION = Math.max(LOADER_SCHEMA_REVISION, 2);

/** PIPE-loader's staging order for the full-bundle files of every revision up to STAGED_FILES_REVISION. */
export const FULL_FILES = STAGING_ORDER.filter((name) =>
  filesOfRevision(STAGED_FILES_REVISION).includes(name),
);
export type FullFile = (typeof STAGING_ORDER)[number];

/** The strict row schema of each file, imported from @citizenrun/shared. */
export const ROW_SCHEMAS: { readonly [F in FullFile | 'zip_centroids' | 'geometry']: z.ZodType } = {
  jurisdictions: BJurisdictionSchema,
  districts: BDistrictSchema,
  district_fallbacks: BDistrictFallbackSchema,
  offices: BOfficeSchema,
  office_powers: BOfficePowerSchema,
  elections: BElectionSchema,
  filing_tracks: BFilingTrackSchema,
  results: BResultSchema,
  people: BPersonSchema,
  person_aliases: BPersonAliasSchema,
  given_name_aliases: BGivenNameAliasSchema,
  officeholders: BOfficeholderSchema,
  power_phrases: BPowerPhrasesSchema,
  search_synonyms: BSearchSynonymSchema,
  forms: BFormSchema,
  zip_centroids: BZipCentroidSchema,
  geometry: BGeometrySchema,
};

/** The civic table whose id civicId gives; null for files whose table is keyed otherwise. */
export const CIVIC_ID_TABLE: { readonly [F in FullFile | 'zip_centroids']: CivicTable | null } = {
  jurisdictions: 'jurisdictions',
  districts: 'districts',
  district_fallbacks: null,
  offices: 'offices',
  office_powers: null,
  elections: 'elections',
  filing_tracks: 'filing_tracks',
  results: 'results',
  people: 'people',
  person_aliases: null,
  given_name_aliases: null,
  officeholders: 'officeholders',
  power_phrases: null, // keyed by the power id
  search_synonyms: null, // keyed by the term
  forms: 'forms',
  zip_centroids: null,
};

/**
 * D-958: the full-bundle files whose load step does not exist yet. A bundle whose revision includes
 * one may carry it: each line is checked against its row schema and counted as `deferred:<file>`,
 * and nothing is staged or loaded. A file leaves this list when its load step is built.
 */
export const DEFERRED_FILES = ['filings'] as const satisfies readonly BundleFileName[];
export type DeferredFile = (typeof DEFERRED_FILES)[number];

/** The strict row schema each deferred file is checked against. */
export const DEFERRED_ROW_SCHEMAS: { readonly [F in DeferredFile]: z.ZodType } = {
  filings: BFilingSchema,
};

/** True when `name` is a file of DEFERRED_FILES. */
export function isDeferredFile(name: string): name is DeferredFile {
  return (DEFERRED_FILES as readonly string[]).includes(name);
}

/** True when `name` is a file of FULL_FILES. */
export function isFullFile(name: string): name is FullFile {
  return (FULL_FILES as readonly string[]).includes(name);
}
