import {
  BCommitteeMembershipSchema,
  BContactPointSchema,
  BDistrictFallbackSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BCampaignLinkSchema,
  BElectorContestSchema,
  BFieldReportResolutionSchema,
  BFilingSchema,
  BFilingTrackSchema,
  BFinanceReportDeadlineSchema,
  BFormSchema,
  BGeometrySchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BLegislativeCommitteeSchema,
  BOfficeholderSchema,
  BOfficePastTermSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BPartySchema,
  BPersonAliasSchema,
  BPersonFactSchema,
  BPersonMergeSchema,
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
  'district_registrations', // D-942: after districts, whose ids it names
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
  'filings', // kept in staging for J-filings.match; no civic table upserts it
  'parties',
  'elector_contests',
  'finance_report_deadlines', // D-945
  'campaign_links', // D-945: after people, whose keys its subject_key names
  'legislative_committees',
  'committee_memberships', // after legislative_committees and people
  'office_pay_years', // D-1024: after offices, whose ids it names
  'contact_points', // D-1125: after jurisdictions and offices, whose ids it names
  'person_facts', // D-1166: after people, whose keys its subject_key names
  'office_past_terms', // D-1166: after offices and people
  'person_merges', // D-1166: pairs of keys of people
] as const satisfies readonly BundleFileName[];

/** The revision whose files the loader stages: forms and filings before the writer may emit them (the writer's rule binds the writer only). */
export const STAGED_FILES_REVISION = Math.max(LOADER_SCHEMA_REVISION, 4);

/** PIPE-loader's staging order for the full-bundle files of every revision up to STAGED_FILES_REVISION. */
export const FULL_FILES = STAGING_ORDER.filter((name) =>
  filesOfRevision(STAGED_FILES_REVISION).includes(name),
);
export type FullFile = (typeof STAGING_ORDER)[number];

/** The strict row schema of each file, imported from @citizenrun/shared. */
export const ROW_SCHEMAS: { readonly [F in FullFile | 'zip_centroids' | 'geometry']: z.ZodType } = {
  jurisdictions: BJurisdictionSchema,
  districts: BDistrictSchema,
  district_registrations: BDistrictRegistrationSchema,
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
  filings: BFilingSchema,
  parties: BPartySchema,
  elector_contests: BElectorContestSchema,
  finance_report_deadlines: BFinanceReportDeadlineSchema,
  campaign_links: BCampaignLinkSchema,
  legislative_committees: BLegislativeCommitteeSchema,
  committee_memberships: BCommitteeMembershipSchema,
  office_pay_years: BOfficePayYearSchema,
  contact_points: BContactPointSchema,
  person_facts: BPersonFactSchema,
  office_past_terms: BOfficePastTermSchema,
  person_merges: BPersonMergeSchema,
  zip_centroids: BZipCentroidSchema,
  geometry: BGeometrySchema,
};

/** The civic table whose id civicId gives; null for files whose table is keyed otherwise. */
export const CIVIC_ID_TABLE: { readonly [F in FullFile | 'zip_centroids']: CivicTable | null } = {
  jurisdictions: 'jurisdictions',
  districts: 'districts',
  district_registrations: 'district_registrations',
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
  filings: 'candidacies', // the candidacy a new key would create (PIPE-loader)
  parties: null, // keyed by the party key
  elector_contests: 'elector_contests',
  finance_report_deadlines: 'finance_report_deadlines',
  campaign_links: 'campaign_links',
  legislative_committees: 'legislative_committees',
  committee_memberships: null,
  office_pay_years: null, // keyed by office, year and period
  contact_points: 'contact_points',
  person_facts: 'person_facts',
  office_past_terms: 'office_past_terms',
  person_merges: null, // a pair joins two rows of people
  zip_centroids: null,
};

/**
 * D-958: the full-bundle files whose load step does not exist yet. A bundle whose revision includes
 * one may carry it: each line is checked against its row schema and counted as `deferred:<file>`,
 * and nothing is staged or loaded. A file leaves this list when its load step is built; none is
 * deferred now that filings are staged for J-filings.match.
 */
export const DEFERRED_FILES: readonly BundleFileName[] = [];
export type DeferredFile = BundleFileName;

/** The strict row schema each deferred file is checked against. */
export const DEFERRED_ROW_SCHEMAS: { readonly [F in DeferredFile]?: z.ZodType } = {};

/**
 * The files whose staged rows outlive the load: J-filings.match reads them (PIPE-loader step 9).
 * `filing_sources` holds one row per manifest `filing_sources` entry (PIPE-loader step 2).
 */
export const MATCH_FILES = ['filings', 'results', 'filing_sources'] as const;

/** True when the manifest carries a file J-filings.match reads: then the load keeps them and enqueues the match. */
export function needsMatch(manifest: { files: readonly { name: string }[] }): boolean {
  return manifest.files.some((file) => file.name === 'filings' || file.name === 'results');
}

/**
 * The files of which a wrong row costs that row and nothing else: it is left out and counted
 * (stats.refused_rows), and the edition is taken.
 */
export const LENIENT_FILES = [
  'contact_points',
  'person_facts',
  'office_past_terms',
  'person_merges',
] as const satisfies readonly FullFile[];
export type LenientFile = (typeof LENIENT_FILES)[number];

/** True when `name` is a file of LENIENT_FILES. */
export function isLenientFile(name: string): name is LenientFile {
  return (LENIENT_FILES as readonly string[]).includes(name);
}

/** True when `name` is a file of DEFERRED_FILES. */
export function isDeferredFile(name: string): name is DeferredFile {
  return (DEFERRED_FILES as readonly string[]).includes(name);
}

/** True when `name` is a file of FULL_FILES. */
export function isFullFile(name: string): name is FullFile {
  return (FULL_FILES as readonly string[]).includes(name);
}

/**
 * The full-bundle files staged after FULL_FILES whose rows no civic table upserts:
 * field_report_resolutions, read by the field-reports step (PIPE-loader-field-reports). Staged
 * whenever the manifest lists it; a bundle without it leaves field_reports untouched (08 3.4 rule 5).
 */
export const SIDE_FILES = ['field_report_resolutions'] as const satisfies readonly BundleFileName[];
export type SideFile = (typeof SIDE_FILES)[number];

/** The strict row schema of each side file. */
export const SIDE_ROW_SCHEMAS: { readonly [F in SideFile]: z.ZodType } = {
  field_report_resolutions: BFieldReportResolutionSchema,
};

/** The row field whose value is a side file's staged id: the report id itself, never a civicId (the report already has its uuid). */
export const SIDE_ROW_ID_FIELD: { readonly [F in SideFile]: string } = {
  field_report_resolutions: 'report_id',
};

/** The stats.counts key of each side file: the table its step writes. */
export const SIDE_COUNT_TABLE: { readonly [F in SideFile]: string } = {
  field_report_resolutions: 'field_reports',
};

/** True when `name` is a file of SIDE_FILES. */
export function isSideFile(name: string): name is SideFile {
  return (SIDE_FILES as readonly string[]).includes(name);
}

/** The stats.counts key of a staged file: its own name, or the table a side file's step writes. */
export function countKey(file: string): string {
  return isSideFile(file) ? SIDE_COUNT_TABLE[file] : file;
}
