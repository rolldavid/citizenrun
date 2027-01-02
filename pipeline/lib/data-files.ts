// The source registers and override files under data/ (PIPE-data-registers): one strict schema and
// one loader each.
import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BSearchSynonymSchema,
  EXECUTIVE_RULE_KINDS,
  ExecutiveRuleIdSchema,
  ISSUE_IDS,
  IanaZoneSchema,
  IsoDateSchema,
  LocalTimeSchema,
  PartySchema,
  RefIdSchema,
  SOURCE_URL_MAX,
  SafeUrlSchema,
  SlugSchema,
  SourceKeySchema,
  StateCodeSchema,
  TrackSchema,
  US_ZONE_NAMES,
  parseSafeUrl,
  text,
} from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import { z } from 'zod';
import {
  TURNOVER_WINDOWS_FILE,
  TurnoverWindowSchema,
  TurnoverWindowsFileSchema,
  loadTurnoverWindows,
  loadTurnoverWindowsSync,
} from '../ops/collection/engine-spine.ts';
import type { TurnoverWindow, TurnoverWindowsFile } from '../ops/collection/engine-spine.ts';
import {
  PHRASES_MAX,
  PHRASES_MIN,
  SEED_PHRASES,
  phraseKey,
  phraseProblem,
} from './data-files-phrases.ts';
import {
  IA_APPOINTED_TOWNSHIPS_FILE,
  IowaAppointedTownshipsFileSchema,
} from './ia-appointed-townships.ts';
import type { IowaAppointedTownshipsFile } from './ia-appointed-townships.ts';
import {
  IL_VACANT_TOWNSHIP_ASSESSORS_FILE,
  IllinoisVacantTownshipAssessorsFileSchema,
} from './il-vacant-township-assessors.ts';
import type { IllinoisVacantTownshipAssessorsFile } from './il-vacant-township-assessors.ts';
import {
  MUNICIPAL_PARTISAN_FILE,
  MunicipalPartisanEntrySchema,
  MunicipalPartisanFileSchema,
  buildMunicipalPartisanIndex,
} from './municipal-partisan.ts';
import type { MunicipalPartisanEntry, MunicipalPartisanFile } from './municipal-partisan.ts';
import {
  MAX_SINGLE_LOAD_REMOVAL_SHARE,
  checkPowerQuoteQuality,
  checkStateRemovalShare,
  isDefinitionOnlyQuote,
  isExecutiveVetoOnlyQuote,
  isWrongCityClassCitation,
} from './power-quote-checks.ts';
import type {
  CheckedOfficePowers,
  CheckedPowerEntry,
  PowerQuoteIssue,
  PowerQuoteIssueKind,
} from './power-quote-checks.ts';
import {
  loadFecMappingSource,
  loadMotionRules,
  loadRubricFiles,
  loadScreenKeywords,
  validateRecordsDir,
} from './data-files-records.ts';
import {
  COUNTY_COMBINED_OFFICES_FILE,
  CountyCombinedOfficeRowSchema,
  buildCountyCombinedOfficeIndex,
  loadCountyCombinedOffices,
  loadCountyCombinedOfficesSync,
  parseCountyCombinedOfficesCsv,
} from './county-combined-offices.ts';
import type {
  CountyCombinedOfficeFamily,
  CountyCombinedOfficeIndex,
  CountyCombinedOfficeRow,
} from './county-combined-offices.ts';
import { DONOR_CATEGORIES_FILE, DonorCategoriesFileSchema } from './data-files-categories.ts';
import { loadFundingDir as loadFundingFolder, validateFundingDir } from './data-files-funding.ts';
import type { StateDonorsFile } from './data-files-funding.ts';
import { dataFileLabel, parseDataFile, readIfPresentSync } from './data-files-yaml.ts';
import { loadOwnerSaves } from './data-files-owner-saves.ts';
import {
  PRECINCT_MAPS_FILE,
  PrecinctMapEntrySchema,
  PrecinctMapsSchema,
  checkPrecinctMaps,
  loadPrecinctMaps,
  precinctMapForState,
} from './data-files-precinct-maps.ts';
import type {
  CountyFipsMode,
  PrecinctMapEntry,
  PrecinctMapFormat,
} from './data-files-precinct-maps.ts';
import { validateTermLimitsDir } from './data-files-term-limits.ts';
import { loadVoteDesk } from './data-files-vote-desk.ts';
import {
  allSites,
  hostOf,
  spelling,
  readOfficerSites,
  type ReviewedSite,
} from './data-files-officers.ts';
import { API_KEY_VARIABLES } from './fetch/hosts.ts';
import type { ApiKeyVariable, SourceHostRules } from './fetch/hosts.ts';
import { HTTP_GAP_REASONS, MODE_REASONS, SOURCE_MODES, compileModeRules } from './fetch/modes.ts';
import type { ModeRule, ModeRules } from './fetch/modes.ts';
import type { FetchClass } from './fetch/types.ts';
import {
  PARTISAN_BY_LAW_FILE,
  PartisanByLawFileSchema,
  loadPartisanByLaw,
  loadPartisanByLawSync,
} from './partisan-by-law.ts';
import type { PartisanByLawFile } from './partisan-by-law.ts';
import { validateIpedsCollegeBoardsFile } from './ipeds-college-boards.ts';
import {
  SPECIAL_DISTRICT_LAWS_FILE,
  SpecialDistrictLawEntrySchema,
  SpecialDistrictLawsFileSchema,
  loadSpecialDistrictLaws,
  loadSpecialDistrictLawsSync,
  lookupSpecialDistrictLaw,
  type SpecialDistrictLawEntry,
  type SpecialDistrictLawsFile,
} from './special-district-laws.ts';
import {
  ADDED_UNITS_FILE,
  ADDED_UNIT_STATES,
  ADDED_UNIT_STATUS_BASES,
  AddedUnitEntrySchema,
  AddedUnitsFileSchema,
  TX_WATER_ALIAS_KINDS,
  TX_WATER_DISTRICT_ALIASES_FILE,
  TxWaterDistrictAliasSchema,
  TxWaterDistrictAliasesFileSchema,
  checkAddedUnitsAgainstTxAliases,
  loadAddedUnits,
  loadAddedUnitsSync,
  loadTxWaterDistrictAliases,
  loadTxWaterDistrictAliasesSync,
} from './data-files-added-units.ts';
import type {
  AddedUnitEntry,
  AddedUnitState,
  AddedUnitStatusBasis,
  AddedUnitsFile,
  TxWaterAliasKind,
  TxWaterDistrictAlias,
  TxWaterDistrictAliasesFile,
} from './data-files-added-units.ts';
import { normaliseParty } from './party.ts';
import { dataDir } from './paths.ts';
import { PIPELINE_STATES } from './states.ts';
import { waveJurisdictions } from './waves.ts';
import { WITHHOLDABLE } from '../bundle/load-status.ts';
import { fragmentFileName } from '../templates/fragments.ts';
import { isTemplateFolder, listTemplateFiles } from '../templates/load.ts';
import { DataFileError, parseYamlWith, readYamlFile } from './yaml.ts';

const HostnameSchema = z
  .string()
  .max(253)
  .regex(
    /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/,
    'not a lower-case host name',
  );
const SpdxSchema = z
  .string()
  .max(60)
  .regex(/^(LicenseRef-[A-Za-z0-9.-]+|[A-Za-z0-9][A-Za-z0-9.+-]*)$/, 'not an SPDX id');
const GeoidCountySchema = z.string().regex(/^\d{5}$/, 'not a five-digit county GEOID');
const RegisterIdSchema = RefIdSchema.max(100);

const SOURCE_KINDS = ['dataset', 'adapter', 'crawl_host', 'photo_source'] as const;
/** The kinds whose non-forbidden entries must record their terms and robots check. */
const KINDS_WITH_TERMS: ReadonlySet<string> = new Set(['dataset', 'adapter', 'photo_source']);
/** The start of an adapter's notes when its host challenged the terms and robots check. */
const CHALLENGED = /^Host challenged the check on (\d{4}-\d{2}-\d{2})/;
/** Why a source the plan looked at is not read (PIPE-filing-adapters-wave). */
const NO_ADAPTER_REASONS = [
  'no_list',
  'rendered_table',
  'pdf_only',
  'robots',
  'terms',
  'login_required',
  'blocked',
  'not_reachable',
] as const;

/** The placeholders a source's URL template may hold (PIPE-data-registers). */
const URL_TEMPLATE_PLACEHOLDERS: Readonly<Record<string, string>> = {
  '{yyyy}': '2028',
  '{yy}': '28',
  '{yyyymmdd}': '20281107',
  '{yyyy_mm_dd}': '2028_11_07',
};
/** What a source's reader reads (PIPE-data-registers). */
const LIST_FORMATS = [
  'csv_file',
  'xlsx_file',
  'html_table',
  'csv_export',
  'rendered_table',
  'zip_csv',
] as const;

/**
 * A URL that changes per cycle or per election date: https, with placeholders only from
 * `URL_TEMPLATE_PLACEHOLDERS`, and a safe URL once they are filled in.
 */
const UrlTemplateSchema = z
  .string()
  .max(SOURCE_URL_MAX)
  .superRefine((value, ctx) => {
    const unknown = (value.match(/\{[^}]*\}?/g) ?? []).filter(
      (placeholder) => !Object.hasOwn(URL_TEMPLATE_PLACEHOLDERS, placeholder),
    );
    if (unknown.length > 0 || value.replace(/\{[^}]*\}/g, '').includes('}')) {
      ctx.addIssue({
        code: 'custom',
        message: `placeholders are only ${Object.keys(URL_TEMPLATE_PLACEHOLDERS).join(', ')}`,
      });
      return;
    }
    let filled = value;
    for (const [placeholder, sample] of Object.entries(URL_TEMPLATE_PLACEHOLDERS)) {
      filled = filled.replaceAll(placeholder, sample);
    }
    if (!SafeUrlSchema.safeParse(filled).success) {
      ctx.addIssue({ code: 'custom', message: 'not a safe https URL once filled in' });
    }
  });

/** One URL the code requests, with the robots.txt line that decides it (7.1 rule 1). */
const RobotsDecisionSchema = z.strictObject({
  url: SafeUrlSchema,
  decision: z.enum(['allowed', 'disallowed', 'absent']),
  rule: text(500).nullable(),
  checked_on: IsoDateSchema,
});

/** Whether a URL answered with `ETag` or `Last-Modified` (7.1 rule 4). */
const ValidatorsSchema = z.strictObject({
  etag: z.boolean(),
  last_modified: z.boolean(),
  checked_on: IsoDateSchema,
});

/** One file of a zip and its header columns (PIPE-state-finance). */
const ZipFileSchema = z.strictObject({
  name: text(300),
  columns: z.array(z.string().min(1).max(300)).max(400),
});

/** How often a source must be read again to meet its field family's target (PIPE-data-registers, D-945). */
export const CADENCES = [
  // Polled several times a day; target: the same day (D-945).
  'intraday',
  'nightly',
  'hourly_in_filing_window',
  'daily',
  'weekly',
  'monthly',
  'on_publication',
  'yearly',
] as const;
export type Cadence = (typeof CADENCES)[number];
const FETCH_CLASSES = [
  'dataset',
  'adapter',
  'crawl',
  'api',
] as const satisfies readonly FetchClass[];

// --- data/sources.yaml ---

/** The header, field list or element paths of a source, as its first build verified them. */
const FieldsSchema = z.array(z.string().min(1).max(300)).min(1).max(400);

/** What fetches a source now: a scheduled job, a hand seed, or nothing yet (D-945). */
export const ScheduleSchema = z.union([
  z.strictObject({
    workflow: z.string().regex(/^pipeline-[a-z0-9-]+\.yml$/),
    job: z.string().regex(/^[a-z0-9-]+$/),
    cron: z.string().min(9).max(40),
  }),
  z.strictObject({ by_hand: text(300) }),
  z.strictObject({ none: text(300) }),
]);
export type Schedule = z.infer<typeof ScheduleSchema>;

/** The release an `on_publication` source waits for, and the longest gap between two releases. */
export const PublicationSchema = z.strictObject({
  name: text(200),
  every_days: z.int().min(1).max(3700),
});
export type Publication = z.infer<typeof PublicationSchema>;

/** The one key variable whose key travels as a bearer token in Authorization (D-1005). */
const AUTHORIZATION_KEY_VARIABLES: readonly ApiKeyVariable[] = ['CORPUS_LAW_KEY'];

/**
 * A public API that issued the project a key (D-981): the pipeline variable that holds the key,
 * the request header it travels in (never a URL), and the API's published limit per key and hour.
 * The header is never Cookie, and Authorization only for the Corpus Law key (D-1005).
 */
export const KeyedApiSchema = z
  .strictObject({
    key_variable: z.enum(API_KEY_VARIABLES),
    key_header: z
      .string()
      .regex(/^[A-Za-z][A-Za-z0-9-]{0,63}$/, 'not a header name')
      .refine((name) => name.toLowerCase() !== 'cookie', 'a key header is never Cookie'),
    limit_per_hour: z.int().min(1).max(1_000_000),
  })
  .superRefine((keyed, ctx) => {
    // The GitHub token goes to GitHub's hosts only (GITHUB_TOKEN_HOSTS); no entry adds one.
    if (keyed.key_variable === 'GITHUB_TOKEN') {
      ctx.addIssue({
        code: 'custom',
        path: ['key_variable'],
        message: 'GITHUB_TOKEN serves no keyed_api entry',
      });
    }
    if (
      keyed.key_header.toLowerCase() === 'authorization' &&
      !AUTHORIZATION_KEY_VARIABLES.includes(keyed.key_variable)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['key_header'],
        message: 'a key header is Authorization only for CORPUS_LAW_KEY',
      });
    }
  });
export type KeyedApi = z.infer<typeof KeyedApiSchema>;

/** A collect recipe id (PIPE-collect). */
export const COLLECT_RECIPE_ID = /^[a-z0-9][a-z0-9-]{2,80}$/;
/** An item id of data/owner-saves.yaml. */
const OWNER_ITEM_ID = /^[a-z0-9][a-z0-9-]{1,99}$/;

export const SourceEntrySchema = z.strictObject({
  id: RegisterIdSchema,
  kind: z.enum(SOURCE_KINDS),
  name: text(200),
  publisher: text(200),
  url: SafeUrlSchema,
  terms_url: SafeUrlSchema.nullable(),
  terms_read_on: IsoDateSchema.nullable(),
  basis: text(500),
  licence_spdx: SpdxSchema.nullable(),
  attribution: text(500).nullable(),
  robots_checked_on: IsoDateSchema.nullable(),
  ci_status: z.enum(['reachable', 'blocked', 'unknown']),
  notes: text(2000).nullable(),
  hosts: z.array(HostnameSchema).min(1).max(25).optional(),
  forbidden: z.boolean().default(false),
  results_host: z.boolean().default(false),
  /** The text an export or its page prints to mark the certified canvass (PIPE-results-state rule 3). */
  certified_label: text(200).optional(),
  /** The host's terms allow automated reading of live election-night returns (D-945). */
  election_night_reads: z.boolean().default(false),
  /** The state's poll-closing hour, local time, that opens an election-night reader's window (D-945). */
  polls_close_local: z
    .string()
    .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
    .optional(),
  /** The state a source serves; `US` for a national source. */
  state: z.union([StateCodeSchema, z.literal('US')]).optional(),
  /** The county of a county-level list. */
  county_geoid: GeoidCountySchema.optional(),
  adapter: z.literal('none').optional(),
  reason: z.enum(NO_ADAPTER_REASONS).optional(),
  url_template: UrlTemplateSchema.optional(),
  list_format: z.enum(LIST_FORMATS).optional(),
  /** The visible text of the export control a visitor clicks, as written on the page. */
  export_control: text(200).optional(),
  robots_decisions: z.array(RobotsDecisionSchema).min(1).max(50).optional(),
  validators: ValidatorsSchema.optional(),
  /** The files of a zip and their header columns. */
  files: z.array(ZipFileSchema).min(1).max(100).optional(),
  cadence: z.enum(CADENCES).optional(),
  schedule: ScheduleSchema.optional(),
  publication: PublicationSchema.optional(),
  fetch_class: z.enum(FETCH_CLASSES).optional(),
  /** A keyed public API, governed by its terms and published limit, not robots.txt (D-981). */
  keyed_api: KeyedApiSchema.optional(),
  /** The header, field list or element paths the first build verified, in order. */
  fields: FieldsSchema.optional(),
  /** A dataset whose data no screen shows yet is left out of the credits (B-attribution; CTL-81). */
  credit: z.literal(false).optional(),
  /** A source the app links to and the pipeline never fetches; the fetcher treats it as forbidden (D-331). */
  link_only: z.literal(true).optional(),
  /** How the source is collected (D-1005). */
  mode: z.enum(SOURCE_MODES).default('http'),
  /** Why the source has its mode, or why an `http` source has a gap. */
  mode_reason: z.enum(MODE_REASONS).optional(),
  mode_checked_on: IsoDateSchema.optional(),
  /** The data/owner-saves.yaml item the owner saves it through. */
  owner_item: z.string().regex(OWNER_ITEM_ID).optional(),
  /** The mirror that serves the source while its live host refuses technically (D-987). */
  mirror: z.enum(['wayback', 'corpus_law']).optional(),
  /** Regular expressions over a request's path and query; a match is aborted (no voter file). */
  refuse_paths: z
    .array(
      z
        .string()
        .min(1)
        .max(200)
        .refine((pattern) => compiles(pattern), 'not a regular expression'),
    )
    .min(1)
    .max(20)
    .optional(),
  /** The collect recipe that reads the source (PIPE-collect). */
  recipe: z.string().regex(COLLECT_RECIPE_ID).optional(),
});
export type SourceEntry = z.infer<typeof SourceEntrySchema>;

export const SourcesFileSchema = z
  .array(SourceEntrySchema)
  .max(10_000)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    const keyedHosts = new Set<string>();
    const keyVariables = new Set<string>();
    entries.forEach((entry, i) => {
      if (seen.has(entry.id)) {
        ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'duplicate source id' });
      }
      seen.add(entry.id);
      const isNoAdapter = entry.adapter === 'none';
      if (isNoAdapter !== (entry.reason !== undefined)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'reason'],
          message: 'reason is present exactly when adapter is none',
        });
      }
      if (isNoAdapter && entry.kind !== 'adapter') {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'adapter'],
          message: 'a row with adapter none has kind adapter',
        });
      }
      if (entry.forbidden && entry.fields !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'fields'],
          message: 'a forbidden entry has no fields',
        });
      }
      if (entry.link_only === true && entry.fields !== undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'fields'],
          message: 'a link_only entry has no fields',
        });
      }
      // A dataset that is read states how it is fetched (PIPE-data-registers); its cadence is
      // required of every read source below.
      if (entry.kind === 'dataset' && isReadSource(entry) && entry.fetch_class === undefined) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'fetch_class'],
          message: 'a dataset entry needs fetch_class',
        });
      }
      // A keyed API is an `api` source that is read, on one host, and its key serves no other
      // entry, so the per-key hourly limit is kept on that one host (D-981).
      if (entry.keyed_api !== undefined) {
        if (entry.fetch_class !== 'api' || !isReadSource(entry)) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'keyed_api'],
            message: 'a keyed_api entry is read and has fetch_class api',
          });
        }
        if (sourceHosts(entry).length !== 1) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'keyed_api'],
            message: 'a keyed_api entry has one host',
          });
        }
        if (keyVariables.has(entry.keyed_api.key_variable)) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'keyed_api'],
            message: 'a key variable serves one keyed_api entry',
          });
        }
        keyVariables.add(entry.keyed_api.key_variable);
        for (const host of sourceHosts(entry)) {
          if (keyedHosts.has(host)) {
            ctx.addIssue({
              code: 'custom',
              path: [i, 'keyed_api'],
              message: 'a host has at most one keyed_api entry',
            });
          }
          keyedHosts.add(host);
        }
      }
      for (const message of modeProblems(entry)) {
        ctx.addIssue({ code: 'custom', path: [i, 'mode'], message });
      }
      if (entry.credit === false && entry.kind !== 'dataset') {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'credit'],
          message: 'an entry with credit false has kind dataset',
        });
      }
      // Every read source states how often it is read and what reads it (D-945).
      if (isReadSource(entry)) {
        for (const field of ['cadence', 'schedule'] as const) {
          if (entry[field] === undefined) {
            ctx.addIssue({
              code: 'custom',
              path: [i, field],
              message: `a source that is read needs ${field}`,
            });
          }
        }
      }
      if ((entry.publication !== undefined) !== (entry.cadence === 'on_publication')) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'publication'],
          message: 'publication is present exactly when cadence is on_publication',
        });
      }
      // An election-night reader is a results host with a poll-closing hour (D-945).
      if (entry.election_night_reads) {
        if (entry.polls_close_local === undefined) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'polls_close_local'],
            message: 'election_night_reads needs polls_close_local',
          });
        }
        if (!entry.results_host) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'results_host'],
            message: 'election_night_reads needs results_host',
          });
        }
      }
      // A source that is not read records no terms (PIPE-data-registers).
      if (
        !KINDS_WITH_TERMS.has(entry.kind) ||
        entry.forbidden ||
        entry.link_only === true ||
        isNoAdapter
      ) {
        return;
      }
      const challenged = entry.kind === 'adapter' ? CHALLENGED.exec(entry.notes ?? '') : null;
      if (challenged !== null) {
        // A host that challenged the check: its terms wait, and the robots date is the day of the check.
        if (entry.robots_checked_on !== challenged[1]) {
          ctx.addIssue({
            code: 'custom',
            path: [i, 'robots_checked_on'],
            message: 'a challenged adapter is robots-checked on the date its notes give',
          });
        }
        return;
      }
      for (const field of ['terms_url', 'terms_read_on', 'robots_checked_on'] as const) {
        if (entry[field] === null) {
          ctx.addIssue({
            code: 'custom',
            path: [i, field],
            message: `a ${entry.kind} entry that is not forbidden needs ${field}`,
          });
        }
      }
    });
  });

/** The mode refinements of one row (D-1005), as messages. */
function modeProblems(entry: SourceEntry): readonly string[] {
  const problems: string[] = [];
  const { mode, mode_reason: reason } = entry;
  if (
    (mode === 'browser-local' || mode === 'manual') &&
    (entry.owner_item === undefined || reason === undefined)
  ) {
    problems.push('a browser-local or manual row needs owner_item and mode_reason');
  }
  if (mode === 'browser' && reason === undefined) {
    problems.push('a browser row needs mode_reason');
  }
  if ((reason === 'terms_forbid' || reason === 'login_or_captcha') && mode !== 'manual') {
    problems.push('terms_forbid and login_or_captcha are manual only');
  }
  if (reason === 'challenge_honest_browser' && mode !== 'browser-local' && mode !== 'manual') {
    problems.push('challenge_honest_browser is browser-local or manual only');
  }
  if (mode === 'http' && reason !== undefined && !HTTP_GAP_REASONS.includes(reason)) {
    problems.push(
      'an http row carries only a gap reason: not_enabled, server_error, page_missing or unreachable',
    );
  }
  if ((entry.forbidden || entry.link_only === true) && mode !== 'http' && mode !== 'manual') {
    problems.push('a forbidden or link_only row is http or manual');
  }
  if (entry.mirror === 'wayback' && reason === 'terms_forbid') {
    problems.push('mirror wayback is refused when mode_reason is terms_forbid');
  }
  if (mode !== 'http' && entry.mode_checked_on === undefined) {
    problems.push('mode_checked_on is present when mode is not http');
  }
  return problems;
}

/** A source the pipeline reads: not forbidden, not link-only, and not a looked-at list with `adapter: none`. */
export function isReadSource(
  entry: Pick<SourceEntry, 'forbidden' | 'adapter' | 'link_only'>,
): boolean {
  return !entry.forbidden && entry.link_only !== true && entry.adapter !== 'none';
}

/** The hosts an entry spans: its `hosts`, else the host of its `url`. */
export function sourceHosts(entry: Pick<SourceEntry, 'url' | 'hosts'>): readonly string[] {
  return entry.hosts ?? [new URL(entry.url).hostname.toLowerCase()];
}

/** The fetcher's host rules and, when a row sets a mode or a mode reason, its URL-to-mode rules. */
export type RegisterHostRules = SourceHostRules & { readonly modeRules?: ModeRules };

function buildModeRule(entry: SourceEntry): ModeRule {
  return Object.freeze({
    sourceId: entry.id,
    mode: entry.mode,
    reason: entry.mode_reason ?? null,
    checkedOn: entry.mode_checked_on ?? null,
    url: entry.url,
    urlTemplate: entry.url_template ?? null,
    hosts: entry.kind === 'crawl_host' ? sourceHosts(entry) : [],
    termsReadOn: entry.terms_read_on,
    forbidden: entry.forbidden,
    linkOnly: entry.link_only === true,
  });
}

function modeRuleOf(entry: SourceEntry): ModeRule | null {
  if (entry.mode === 'http' && entry.mode_reason === undefined) {
    return null;
  }
  return buildModeRule(entry);
}

/**
 * The fetcher's host rules from the register: forbidden and link-only hosts, results hosts, the
 * hosts of keyed public APIs that are read, and the URL-to-mode rules of the rows that set
 * a mode, plus reviewed plain-HTTP siblings sharing those hosts so path specificity can resolve.
 */
export function sourceHostRules(entries: readonly SourceEntry[]): RegisterHostRules {
  const collect = (keep: (entry: SourceEntry) => boolean): readonly string[] =>
    Object.freeze([...new Set(entries.filter(keep).flatMap(sourceHosts))]);
  // Results hosts whose terms allow reading live returns on election night.
  const electionNightHosts = entries.flatMap((entry) => {
    const close = entry.polls_close_local;
    if (!entry.results_host || !entry.election_night_reads || close === undefined) {
      return [];
    }
    return sourceHosts(entry).map((host) => Object.freeze({ host, pollsCloseLocal: close }));
  });
  const baseModeRules = entries.flatMap((entry) => {
    const rule = modeRuleOf(entry);
    return rule === null ? [] : [rule];
  });
  const nonHttpHosts = new Set<string>();
  for (const rule of baseModeRules) {
    if (rule.mode === 'http') {
      continue;
    }
    for (const host of rule.hosts) {
      nonHttpHosts.add(host.toLowerCase());
    }
    try {
      nonHttpHosts.add(new URL(rule.url).hostname.toLowerCase());
    } catch {
      // Malformed URLs cannot match any host.
    }
  }
  const modeRules: ModeRule[] = [];
  for (const entry of entries) {
    const explicit = modeRuleOf(entry);
    if (explicit !== null) {
      modeRules.push(explicit);
      continue;
    }
    if (nonHttpHosts.size === 0) {
      continue;
    }
    const matchingHosts = sourceHosts(entry).filter((host) => nonHttpHosts.has(host.toLowerCase()));
    if (matchingHosts.length === 0) {
      continue;
    }
    if (entry.forbidden || entry.link_only === true || entry.terms_read_on !== null) {
      modeRules.push(
        Object.freeze({
          ...buildModeRule(entry),
          hosts: entry.kind === 'crawl_host' ? matchingHosts : [],
        }),
      );
    }
  }
  return Object.freeze({
    ...(electionNightHosts.length === 0
      ? {}
      : { electionNightHosts: Object.freeze(electionNightHosts) }),
    ...(modeRules.length === 0 ? {} : { modeRules: compileModeRules(modeRules) }),
    forbiddenHosts: collect((entry) => entry.forbidden || entry.link_only === true),
    resultsHosts: collect((entry) => entry.results_host),
    keyedApis: Object.freeze(
      entries.flatMap((entry) => {
        const keyed = entry.keyed_api;
        if (keyed === undefined || entry.fetch_class !== 'api' || !isReadSource(entry)) {
          return [];
        }
        return sourceHosts(entry).map((host) =>
          Object.freeze({
            host,
            keyVariable: keyed.key_variable,
            keyHeader: keyed.key_header,
            limitPerHour: keyed.limit_per_hour,
          }),
        );
      }),
    ),
  });
}

// --- the other registers ---

export const PhotoTermsEntrySchema = z.strictObject({
  jurisdiction_key: SourceKeySchema,
  host: HostnameSchema,
  terms_url: SafeUrlSchema,
  quote: text(2000),
  retrieved_on: IsoDateSchema,
});
export type PhotoTermsEntry = z.infer<typeof PhotoTermsEntrySchema>;

export const StatewideWikidataEntrySchema = z.strictObject({
  person_id: z.string().regex(/^ocd-person\/[0-9a-f-]{36}$/u, 'not an Open States person id'),
  wikidata_qid: z.string().regex(/^Q\d+$/u, 'not a Wikidata Q-id'),
});
export const StatewideWikidataFileSchema = z.strictObject({
  schema_version: z.literal(1),
  entries: z.array(StatewideWikidataEntrySchema).max(2000),
});
export type StatewideWikidataFile = z.infer<typeof StatewideWikidataFileSchema>;

const WIKIDATA_QID = /^Q\d+$/u;

export const GovernorTermEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    position_id: z.string().regex(WIKIDATA_QID, 'not a Wikidata position Q-id'),
    person_id: z.string().regex(WIKIDATA_QID, 'not a Wikidata person Q-id'),
    since: IsoDateSchema,
    until: IsoDateSchema.nullable(),
    until_as_printed: IsoDateSchema.nullable().optional(),
    agrees_with_openstates: z.enum(['yes', 'not in that file', 'start not found']),
  })
  .refine((entry) => entry.until === null || entry.since < entry.until, {
    message: 'since must precede until',
    path: ['until'],
  });
export type GovernorTermEntry = z.infer<typeof GovernorTermEntrySchema>;

export const GovernorTermsFileSchema = z
  .strictObject({
    schema_version: z.literal(1),
    entries: z.array(GovernorTermEntrySchema).min(1).max(2000),
  })
  .superRefine((file, ctx) => {
    const byState = new Map<string, { index: number; entry: GovernorTermEntry }[]>();
    const seen = new Set<string>();
    file.entries.forEach((entry, index) => {
      const key = `${entry.state}|${entry.person_id}|${entry.since}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['entries', index, 'since'],
          message: 'duplicate governor term entry',
        });
      }
      seen.add(key);
      const list = byState.get(entry.state) ?? [];
      list.push({ index, entry });
      byState.set(entry.state, list);
    });
    for (const items of byState.values()) {
      const openEnded = items.filter(({ entry }) => entry.until === null);
      if (openEnded.length > 1) {
        const extra = openEnded[1];
        if (extra !== undefined) {
          ctx.addIssue({
            code: 'custom',
            path: ['entries', extra.index, 'until'],
            message: 'a state may have at most one open-ended governor term',
          });
        }
      }
      const ordered = [...items].sort((a, b) =>
        a.entry.since < b.entry.since ? -1 : a.entry.since > b.entry.since ? 1 : 0,
      );
      for (let i = 1; i < ordered.length; i += 1) {
        const prev = ordered[i - 1];
        const curr = ordered[i];
        if (prev === undefined || curr === undefined) continue;
        if (prev.entry.until === null || prev.entry.until > curr.entry.since) {
          ctx.addIssue({
            code: 'custom',
            path: ['entries', curr.index, 'since'],
            message: 'governor terms in one state must not overlap',
          });
        }
      }
    }
  });
export type GovernorTermsFile = z.infer<typeof GovernorTermsFileSchema>;

export const BoundarySourceSchema = z
  .strictObject({
    key: RegisterIdSchema,
    place_geoid: z
      .string()
      .regex(/^\d{7}$/, 'not a seven-digit place GEOID')
      .optional(),
    county_geoid: z
      .string()
      .regex(/^\d{5}$/, 'not a five-digit county GEOID')
      .optional(),
    school_geoid: z
      .string()
      .regex(/^\d{7}$/, 'not a seven-digit school district GEOID')
      .optional(),
    cousub_geoid: z
      .string()
      .regex(/^\d{10}$/, 'not a ten-digit county subdivision GEOID')
      .optional(),
    state_geoid: z
      .string()
      .regex(/^\d{2}$/, 'not a two-digit state GEOID')
      .optional(),
    state_fips: z
      .string()
      .regex(/^\d{2}$/, 'not a two-digit state FIPS code')
      .optional(),
    /** Property carrying each feature's unit GEOID or name in a multi-unit layer. */
    unit_field: text(100).optional(),
    /** Optional mapping from trimmed unit_field values (case-insensitive) to unit GEOIDs (2, 5-7, or 10 digits). */
    unit_map: z
      .record(text(100), z.string().regex(/^(?:\d{2}|\d{5,7}|\d{10})$/, 'not a unit GEOID'))
      .optional(),
    /** Optional leading character length taken from unit_field to form the unit GEOID (e.g. 5 for county). */
    unit_prefix_length: z.int().min(5).max(7).optional(),
    /** Property to dissolve split polygon parts by before deduplicating labels. */
    dissolve_field: text(100).optional(),
    /** Whether district voters elect the seat ('district') or the whole unit votes ('whole_unit'). */
    voters: z.enum(['district', 'whole_unit']).optional(),
    /** Optional list of office type IDs permitted to bind to this layer's districts. */
    office_types: z.array(RefIdSchema.max(60)).min(1).max(20).optional(),
    /** Unit GEOIDs omitted from a multi-unit layer (for example, superseded county lines). */
    exclude_geoids: z
      .array(z.string().regex(/^(?:\d{2}|\d{5,7}|\d{10})$/, 'not a unit GEOID'))
      .min(1)
      .max(200)
      .optional(),
    url: SafeUrlSchema,
    publisher: text(200),
    licence_text: text(2000),
    retrieved_on: IsoDateSchema,
    label_field: text(100),
    /** Optional rule for extracting the district identifier from label_field before prefixing. */
    label_extract: z.enum(['last_integer']).optional(),
    /** Optional mapping from raw/extracted label values to canonical labels (e.g. '1' -> 'I'). */
    label_map: z.record(text(60), text(60)).optional(),
    /** Written before each label when the layer holds only the number ('District ' + '3'). */
    label_prefix: text(60).optional(),
    /** Skip individual features with missing labels or invalid polygons instead of rejecting the layer. */
    skip_invalid_features: z.boolean().optional(),
    /** Follow ArcGIS resultOffset pagination when a query hits the server's transfer limit. */
    paginate: z.boolean().optional(),
    /** Override the default 12% population deviation cap when a board intentionally has unequal seats. */
    max_population_deviation_pct: z.number().min(1).max(100).optional(),
    format: z.enum(['geojson', 'tiger_cousub']),
  })
  .superRefine((entry, ctx) => {
    const targets = [
      entry.place_geoid,
      entry.county_geoid,
      entry.school_geoid,
      entry.cousub_geoid,
      entry.state_geoid,
      entry.state_fips,
    ].filter((value) => value !== undefined);
    if (targets.length !== 1) {
      ctx.addIssue({
        code: 'custom',
        message:
          'set exactly one of place_geoid, county_geoid, school_geoid, cousub_geoid, state_geoid, or state_fips',
        path: ['place_geoid'],
      });
    }
    if (
      entry.state_fips !== undefined &&
      entry.format === 'geojson' &&
      entry.unit_field === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        message: 'a state_fips geojson layer requires unit_field',
        path: ['unit_field'],
      });
    }
    if (entry.format === 'tiger_cousub' && entry.state_fips === undefined) {
      ctx.addIssue({
        code: 'custom',
        message: 'a tiger_cousub layer requires state_fips',
        path: ['state_fips'],
      });
    }
  });
export type BoundarySource = z.infer<typeof BoundarySourceSchema>;

/** The single unit code a boundary entry targets, or null for a multi-unit state layer. */
export function boundaryUnitGeoid(entry: BoundarySource): string | null {
  return (
    entry.place_geoid ??
    entry.county_geoid ??
    entry.school_geoid ??
    entry.cousub_geoid ??
    entry.state_geoid ??
    null
  );
}

/** The two-digit state FIPS code a boundary entry belongs to. */
export function boundaryStateFips(entry: BoundarySource): string {
  return (
    entry.state_fips ??
    entry.state_geoid ??
    entry.place_geoid ??
    entry.county_geoid ??
    entry.school_geoid ??
    entry.cousub_geoid ??
    ''
  ).slice(0, 2);
}

/**
 * The boundary layer a registry row publishes, loaded by PIPE-registry-boundaries (D-321): the
 * layer's URL and format, the fields that give each feature its name, id and type, and the type
 * values kept (every feature when both are null).
 */
export const RegistryBoundarySchema = z
  .strictObject({
    url: SafeUrlSchema,
    format: z.enum(['geojson', 'shapefile']),
    name_field: text(100),
    id_field: text(100),
    prev_name_field: text(100).nullable().optional(),
    unit_id_prefix: text(40).nullable().optional(),
    boundary_kind: z.enum(['legal_border', 'tax_map', 'service_area', 'coterminous']).optional(),
    map_year: text(40).nullable().optional(),
    dissolve_by_name: z.boolean().optional(),
    exclude_names: z.array(text(200)).max(50).optional(),
    county_geoids: z.array(GeoidCountySchema).min(1).max(20).optional(),
    type_field: text(100).nullable(),
    type_values: z.array(text(200)).min(1).max(200).nullable(),
    licence_text: text(2000),
    retrieved_on: IsoDateSchema,
  })
  .refine((boundary) => (boundary.type_field === null) === (boundary.type_values === null), {
    message: 'type_field and type_values are both set or both null',
    path: ['type_values'],
  });
export type RegistryBoundary = z.infer<typeof RegistryBoundarySchema>;

export const RegistryEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    name: text(200),
    url: SafeUrlSchema,
    publisher: text(200),
    licence_text: text(2000),
    retrieved_on: IsoDateSchema,
    provides: z
      .array(z.enum(['boundaries', 'election_calendar', 'rosters', 'district_list']))
      .min(1)
      .max(4),
    boundary: RegistryBoundarySchema.optional(),
  })
  .refine((entry) => entry.boundary === undefined || entry.provides.includes('boundaries'), {
    message: 'a row with a boundary block provides boundaries',
    path: ['provides'],
  });
export type RegistryEntry = z.infer<typeof RegistryEntrySchema>;

export const CoopEinOverrideSchema = z.strictObject({
  eia_utility_number: z.int().min(1).max(99_999_999),
  ein: z.union([z.string().regex(/^\d{9}$/, 'not a nine-digit EIN'), z.literal('none')]),
  reason: text(500),
});
export type CoopEinOverride = z.infer<typeof CoopEinOverrideSchema>;

export const CountyNameOverrideSchema = z.strictObject({
  state: StateCodeSchema,
  eia_name: text(200),
  geoids: z.array(GeoidCountySchema).min(1).max(50),
});
export type CountyNameOverride = z.infer<typeof CountyNameOverrideSchema>;

const CalendarDateSchema = IsoDateSchema.refine(isCalendarDate, 'not a calendar date');

export const UnitOverrideSchema = z
  .strictObject({
    pid6: z.string().regex(/^\d{6}$/, 'not a six-digit PID6'),
    website: SafeUrlSchema.optional(),
    name: text(200).optional(),
    // Two-digit FIPS state code when the listing assigns a unit to the wrong state.
    fips_state: z
      .string()
      .regex(/^\d{2}$/, 'not a two-digit FIPS state code')
      .optional(),
    // Three-digit FIPS county code for an added unit or county correction.
    fips_county: z
      .string()
      .regex(/^\d{3}$/, 'not a three-digit FIPS county code')
      .optional(),
    // Additional three-digit FIPS county codes for a multi-county special district tied to more than one county.
    extra_fips_counties: z
      .array(z.string().regex(/^\d{3}$/, 'not a three-digit FIPS county code'))
      .min(1)
      .max(20)
      .optional(),
    // The unit's place code in the TIGER vintage in use, where the listing has an older one (D-887).
    fips_place: z
      .string()
      .regex(/^\d{5}$/, 'not a five-digit FIPS place code')
      .optional(),
    tab: z
      .enum(['General Purpose', 'Special District', 'School District', 'DEP School Dist'])
      .optional(),
    unit_type: z.enum(['1 - COUNTY', '2 - MUNICIPAL', '3 - TOWNSHIP']).optional(),
    county_area_name: text(200).optional(),
    function_name: text(200).optional(),
    school_level_description: text(200).optional(),
    add: z.literal(true).optional(),
    exclude: z.literal(true).optional(),
    // Overrides a Census inactive flag when official state/county records prove the unit operates.
    active: z.literal(true).optional(),
    // First calendar day (YYYY-MM-DD) the override takes effect (e.g. a rename or merger date).
    effective_on: CalendarDateSchema.optional(),
    // Calendar day (YYYY-MM-DD) on which a dissolved or merged unit ceases to exist.
    ended_on: CalendarDateSchema.optional(),
    // PID6 of the successor unit that assumed this unit's duties after merger or reorganization.
    successor_pid6: z
      .string()
      .regex(/^\d{6}$/, 'not a six-digit PID6')
      .optional(),
    source_url: SafeUrlSchema.optional(),
    reason: text(500),
  })
  .refine(
    (row) =>
      row.website !== undefined ||
      row.name !== undefined ||
      row.fips_state !== undefined ||
      row.fips_county !== undefined ||
      row.extra_fips_counties !== undefined ||
      row.county_area_name !== undefined ||
      row.fips_place !== undefined ||
      row.add !== undefined ||
      row.exclude !== undefined ||
      row.active !== undefined ||
      row.ended_on !== undefined,
    'an override sets website, name, fips_state, fips_county, extra_fips_counties, county_area_name, fips_place, add, exclude, active or ended_on',
  )
  .refine(
    (row) => !(row.add === true && row.exclude === true),
    'an override cannot set both add and exclude',
  )
  .refine(
    (row) => !(row.active === true && row.exclude === true),
    'an override cannot set both active and exclude',
  )
  .refine(
    (row) =>
      row.add !== true ||
      (row.name !== undefined && row.fips_state !== undefined && row.tab !== undefined),
    'an added unit override requires name, fips_state and tab',
  )
  .refine(
    (row) => !(row.add === true && row.tab === 'General Purpose' && row.unit_type === undefined),
    'an added General Purpose unit override requires unit_type',
  )
  .refine(
    (row) =>
      row.effective_on === undefined ||
      row.ended_on === undefined ||
      row.effective_on <= row.ended_on,
    'effective_on must be on or before ended_on',
  );
export type UnitOverride = z.infer<typeof UnitOverrideSchema>;

/** Lower-case and unaccented, as B-given_name_aliases stores them. */
const GivenNameSchema = z
  .string()
  .regex(/^[a-z][a-z' -]{0,40}$/, 'not a lower-case unaccented name');

export const NicknamePairSchema = z.strictObject({
  canonical: GivenNameSchema,
  alias: GivenNameSchema,
  note: text(200),
});
export type NicknamePair = z.infer<typeof NicknamePairSchema>;

function isConstructibleZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** An IANA zone the platform knows and a closing time can be shown in (US_ZONE_NAMES). */
const UsZoneSchema = IanaZoneSchema.refine(isConstructibleZone, 'not an IANA time zone').refine(
  (zone) => !isConstructibleZone(zone) || Object.hasOwn(US_ZONE_NAMES, zone),
  'not a zone of US_ZONE_NAMES',
);

const FIPS_BY_STATE: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map((row) => [row.code, row.fips]),
);

export const TimezoneEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    default: UsZoneSchema,
    county_overrides: z
      .array(z.strictObject({ county_geoid: GeoidCountySchema, zone: UsZoneSchema }))
      .max(300),
    source_url: SafeUrlSchema,
    quote: text(2000),
    citation: text(300),
  })
  .superRefine((entry, ctx) => {
    const fips = FIPS_BY_STATE.get(entry.state);
    if (fips === undefined) {
      ctx.addIssue({ code: 'custom', path: ['state'], message: 'not one of the 50 states or DC' });
    }
    const seen = new Set<string>();
    entry.county_overrides.forEach((override, i) => {
      if (fips !== undefined && !override.county_geoid.startsWith(fips)) {
        ctx.addIssue({
          code: 'custom',
          path: ['county_overrides', i, 'county_geoid'],
          message: 'the county is outside the entry state',
        });
      }
      if (seen.has(override.county_geoid)) {
        ctx.addIssue({
          code: 'custom',
          path: ['county_overrides', i, 'county_geoid'],
          message: 'the county is listed twice',
        });
      }
      seen.add(override.county_geoid);
      if (override.zone === entry.default) {
        ctx.addIssue({
          code: 'custom',
          path: ['county_overrides', i, 'zone'],
          message: 'an override names a zone other than the default',
        });
      }
    });
  });
export type TimezoneEntry = z.infer<typeof TimezoneEntrySchema>;

export const TimezonesFileSchema = z
  .array(TimezoneEntrySchema)
  .max(51)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, i) => {
      if (seen.has(entry.state)) {
        ctx.addIssue({ code: 'custom', path: [i, 'state'], message: 'the state has two entries' });
      }
      seen.add(entry.state);
    });
  });

const PartyLabelSchema = z
  .string()
  .max(60)
  .regex(/^[a-z0-9]+([ -][a-z0-9]+)*$/, 'not a lower-case label');

/** A party's display name as an official list of parties prints it (PIPE-data-parties, D-944). */
export const PartyNameSchema = z.strictObject({
  name: text(120),
  source_url: SafeUrlSchema,
  quote: text(500),
  retrieved_on: IsoDateSchema,
});
export type PartyName = z.infer<typeof PartyNameSchema>;

/** The key no official name is ever given: independent is a label kind, never a party (D-944). */
const UNNAMED_PARTY_KEY = 'independent';

export const PartiesFileSchema = z
  .strictObject({
    aliases: z.record(PartySchema, z.array(PartyLabelSchema).min(1).max(50)),
    state_aliases: z
      .record(
        z.string().regex(/^[A-Z]{2}$/, 'not a two-letter state code'),
        z.record(PartySchema, z.array(PartyLabelSchema).min(1).max(50)),
      )
      .optional(),
    nonpartisan: z.array(PartyLabelSchema).max(50),
    names: z.record(PartySchema, PartyNameSchema),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>(file.nonpartisan);
    for (const [key, labels] of Object.entries(file.aliases)) {
      labels.forEach((label, i) => {
        if (seen.has(label)) {
          ctx.addIssue({
            code: 'custom',
            path: ['aliases', key, i],
            message: 'the label is listed twice',
          });
        }
        seen.add(label);
      });
    }
    if (file.state_aliases !== undefined) {
      for (const [state, stateMap] of Object.entries(file.state_aliases)) {
        const stateSeen = new Set<string>();
        for (const [key, labels] of Object.entries(stateMap)) {
          labels.forEach((label, i) => {
            if (stateSeen.has(label)) {
              ctx.addIssue({
                code: 'custom',
                path: ['state_aliases', state, key, i],
                message: 'the state label is listed twice',
              });
            }
            stateSeen.add(label);
          });
        }
      }
    }
    for (const [key, entry] of Object.entries(file.names)) {
      if (key === UNNAMED_PARTY_KEY) {
        ctx.addIssue({
          code: 'custom',
          path: ['names', key],
          message: 'independent is not a party and has no name',
        });
        continue;
      }
      // The name must give its own key, directly or through an alias of that key.
      if (normaliseParty(entry.name, file) !== key) {
        ctx.addIssue({
          code: 'custom',
          path: ['names', key, 'name'],
          message: 'the name does not normalise to its key and no alias of the key lists it',
        });
      }
    }
  });
export type PartiesFile = z.infer<typeof PartiesFileSchema>;

// --- data/snapshot-sources.yaml ---

/** A value still to be recorded: `<...>`. */
export const MARKER = /^<[^<>]+>$/;

function isRecipeUrl(value: string): boolean {
  return SafeUrlSchema.safeParse(value.replaceAll('{election_id}', '0')).success;
}

function compiles(pattern: string): boolean {
  try {
    new RegExp(pattern);
    return true;
  } catch {
    return false;
  }
}

/** A recipe string: a marker, or a value that passes `check`. */
function recipeValue(max: number, check: (value: string) => boolean, message: string) {
  return z
    .string()
    .min(1)
    .max(max)
    .refine((value) => MARKER.test(value) || check(value), message);
}

const RecipeUrlSchema = recipeValue(2048, isRecipeUrl, 'not an https URL or a <...> marker');
const RecipeTextSchema = recipeValue(
  200,
  (value) => text(200).safeParse(value).success,
  'not text',
);

export const SnapshotRecipeSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('get'), url: RecipeUrlSchema }),
  z.strictObject({
    kind: z.literal('discover_get'),
    page: RecipeUrlSchema,
    link_pattern: recipeValue(300, compiles, 'not a regular expression or a <...> marker'),
  }),
  z.strictObject({
    kind: z.literal('playwright_export'),
    url: RecipeUrlSchema,
    election_ids_from: RecipeUrlSchema.optional(),
    election_select: RecipeTextSchema.optional(),
    export_button_text: RecipeTextSchema,
  }),
  // A list a collect recipe archives (PIPE-collect).
  z.strictObject({ kind: z.literal('collect'), recipe: z.string().regex(COLLECT_RECIPE_ID) }),
]);
export type SnapshotRecipe = z.infer<typeof SnapshotRecipeSchema>;

export const SnapshotSourceSchema = z
  .strictObject({
    source: SlugSchema,
    state: StateCodeSchema,
    always: z.boolean(),
    windows: z
      .array(z.strictObject({ from: IsoDateSchema, to: IsoDateSchema }))
      .max(20)
      .optional(),
    blocked: z.boolean().optional(),
    recipe: SnapshotRecipeSchema,
  })
  .superRefine((entry, ctx) => {
    (entry.windows ?? []).forEach((window, i) => {
      if (window.from > window.to) {
        ctx.addIssue({
          code: 'custom',
          path: ['windows', i],
          message: 'a window ends before it starts',
        });
      }
    });
    if (!entry.always && (entry.windows ?? []).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['windows'],
        message: 'an entry that is not always needs a window',
      });
    }
  });
export type SnapshotSource = z.infer<typeof SnapshotSourceSchema>;

export const SnapshotSourcesFileSchema = z
  .array(SnapshotSourceSchema)
  .max(500)
  .superRefine((entries, ctx) => {
    const seen = new Set<string>();
    entries.forEach((entry, i) => {
      if (seen.has(entry.source)) {
        ctx.addIssue({ code: 'custom', path: [i, 'source'], message: 'duplicate source' });
      }
      seen.add(entry.source);
    });
  });

/** True when a recipe value of the entry is still a `<...>` marker; the archiver refuses such an entry. */
export function hasMarker(entry: SnapshotSource): boolean {
  return Object.values(entry.recipe).some(
    (value) => typeof value === 'string' && MARKER.test(value),
  );
}

// --- data/wave-dates.yaml ---

/** True when `d` (YYYY-MM-DD) names a day of the calendar: 2028-02-29 is one, 2028-02-30 is not. */
function isCalendarDate(d: string): boolean {
  const [y, m, day] = d.split('-').map(Number);
  if (y === undefined || m === undefined || day === undefined) {
    return false;
  }
  const date = new Date(Date.UTC(y, m - 1, day));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === day;
}

/** One wave jurisdiction's first 2028 filing window, with its source (PIPE-wave-plan). */
export const WaveDateRowSchema = z.strictObject({
  state: StateCodeSchema.refine((s) => waveJurisdictions().includes(s), 'not a wave jurisdiction'),
  first_2028_window_opens: IsoDateSchema.refine(isCalendarDate, 'not a calendar date').refine(
    (d) => d <= '2028-12-31',
    'later than 2028',
  ),
  source_url: SafeUrlSchema,
  quote: text(2000),
  basis: z.enum(['published', 'computed_from_statute']),
});
export type WaveDateRow = z.infer<typeof WaveDateRowSchema>;

export const WaveDatesSchema = z.array(WaveDateRowSchema).superRefine((rows, ctx) => {
  const seen = new Set<string>();
  const reported = new Set<string>();
  rows.forEach((row, i) => {
    if (seen.has(row.state) && !reported.has(row.state)) {
      ctx.addIssue({ code: 'custom', path: [i, 'state'], message: 'duplicate state' });
      reported.add(row.state);
    }
    seen.add(row.state);
  });
});

// --- data/finance-calendars.yaml: the finance states' report due dates (PIPE-data-registers, D-945) ---

/** The file under data/ that holds the finance states' reporting calendars. */
export const FINANCE_CALENDARS_FILE = 'finance-calendars.yaml';

/**
 * One reporting calendar page of a finance state: the report due dates it states, the page and the
 * text that states them. `money --due` runs the state while a date d holds d <= today <= d + 2.
 */
export const FinanceCalendarRowSchema = z.strictObject({
  state: StateCodeSchema,
  /** The state's finance source in data/sources.yaml. */
  source_id: RegisterIdSchema,
  due_dates: z
    .array(CalendarDateSchema)
    .min(1)
    .max(60)
    .refine(
      (dates) => dates.every((date, i) => i === 0 || (dates[i - 1] ?? '') < date),
      'due dates are ascending and unique',
    ),
  source_url: SafeUrlSchema,
  quote: text(4000),
  retrieved_on: CalendarDateSchema,
});
export type FinanceCalendarRow = z.infer<typeof FinanceCalendarRowSchema>;

export const FinanceCalendarsFileSchema = z
  .array(FinanceCalendarRowSchema)
  .max(500)
  .superRefine((rows, ctx) => {
    const pages = new Set<string>();
    const sourceOf = new Map<string, string>();
    rows.forEach((row, i) => {
      const page = `${row.state} ${row.source_url}`;
      if (pages.has(page)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'source_url'],
          message: 'duplicate calendar page',
        });
      }
      pages.add(page);
      const named = sourceOf.get(row.state);
      if (named !== undefined && named !== row.source_id) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'source_id'],
          message: "a state's calendars name one source",
        });
      }
      sourceOf.set(row.state, row.source_id);
    });
  });

/** The problems of calendar rows whose `source_id` is not a read source of their state. */
export function financeCalendarProblems(
  rows: readonly FinanceCalendarRow[],
  sources: readonly SourceEntry[],
): readonly string[] {
  const byId = new Map(sources.map((entry) => [entry.id, entry]));
  return rows.flatMap((row, i) => {
    const source = byId.get(row.source_id);
    if (source === undefined || !isReadSource(source)) {
      return [
        `${FINANCE_CALENDARS_FILE} [${String(i)}].source_id: not a read source of sources.yaml`,
      ];
    }
    if (source.state !== row.state) {
      return [`${FINANCE_CALENDARS_FILE} [${String(i)}].source_id: a source of another state`];
    }
    return [];
  });
}

/**
 * The finance calendars, each row's source checked against data/sources.yaml. A data folder without
 * the file has no calendar, so `money --due` runs no state.
 */
export async function loadFinanceCalendars(
  dir: string = dataDir(),
): Promise<readonly FinanceCalendarRow[]> {
  if (!existsSync(join(dir, FINANCE_CALENDARS_FILE))) {
    return Object.freeze([]);
  }
  const rows = await load(dir, FINANCE_CALENDARS_FILE, FinanceCalendarsFileSchema);
  const problems = financeCalendarProblems(rows, await loadSources(dir));
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return rows;
}

// --- data/funding/states/<scope>/report-dates.yaml (DATA-funding-state-report-dates, D-945) ---

/** The most calendar years a report-dates file spans: the current and the next two-year cycle. */
const REPORT_DATES_YEARS = 4;

const StateReportDateSchema = z.strictObject({
  date: CalendarDateSchema,
  /** The report's name as the calendar prints it. */
  report: text(300),
  /** The calendar's words for that date. */
  quote: text(2000),
});

/**
 * A state's published report due dates for its legislators' campaigns, each with the agency
 * calendar's words, read from `source_url` on `checked_on`. Dates ascending (two reports may fall
 * due on one day, never one report twice on a day), at most the current and next cycle's.
 * `money-state-due` reads it for the deadline runs.
 */
export const StateReportDatesSchema = z
  .strictObject({
    // The folder's scope: a state code, or a local scope `<ST>-<LOCAL>`.
    state: z.string().regex(/^[A-Z]{2}(-[A-Z0-9]{2,8})?$/),
    source_url: SafeUrlSchema,
    checked_on: CalendarDateSchema,
    dates: z.array(StateReportDateSchema).min(1).max(200),
  })
  .superRefine((file, ctx) => {
    const seen = new Set<string>();
    file.dates.forEach((entry, i) => {
      const previous = file.dates[i - 1];
      if (previous !== undefined && previous.date > entry.date) {
        ctx.addIssue({
          code: 'custom',
          path: ['dates', i, 'date'],
          message: 'dates are ascending',
        });
      }
      const key = `${entry.date} ${entry.report}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: ['dates', i, 'report'],
          message: 'a report is due once on a date',
        });
      }
      seen.add(key);
    });
    const first = Number(file.dates[0]?.date.slice(0, 4));
    const last = Number(file.dates[file.dates.length - 1]?.date.slice(0, 4));
    if (last - first >= REPORT_DATES_YEARS) {
      ctx.addIssue({
        code: 'custom',
        path: ['dates'],
        message: 'the dates span more than the current and next cycle',
      });
    }
  });
export type StateReportDates = z.infer<typeof StateReportDatesSchema>;

// --- data/training.yaml: the training referrals at the end of a run plan (D-479) ---

export const TrainingLinkSchema = z.strictObject({
  name: z.string().min(1).max(120),
  url: z
    .string()
    .max(SOURCE_URL_MAX)
    .refine((u) => parseSafeUrl(u, SOURCE_URL_MAX) !== null, 'not a safe https URL'),
  scope: z.string().min(1).max(120),
  cost: z.string().min(1).max(60),
});
export const TrainingFileSchema = z.array(TrainingLinkSchema).max(50);
export type TrainingLinkRow = z.infer<typeof TrainingLinkSchema>;

// --- loaders ---

/** The register files and their schemas, by file name under data/. */
export const REGISTER_FILES = Object.freeze({
  sources: { file: 'sources.yaml', schema: SourcesFileSchema },
  photoTerms: { file: 'photo_terms.yaml', schema: z.array(PhotoTermsEntrySchema).max(5000) },
  statewideWikidata: { file: 'statewide-wikidata.yaml', schema: StatewideWikidataFileSchema },
  governorTerms: { file: 'governor-terms.yaml', schema: GovernorTermsFileSchema },
  boundarySources: {
    file: 'boundary_sources.yaml',
    schema: z.array(BoundarySourceSchema).max(5000),
  },
  registries: { file: 'registries.yaml', schema: z.array(RegistryEntrySchema).max(500) },
  coopEinOverrides: {
    file: 'coop_ein_overrides.yaml',
    schema: z.array(CoopEinOverrideSchema).max(5000),
  },
  countyNameOverrides: {
    file: 'county-name-overrides.yaml',
    schema: z.array(CountyNameOverrideSchema).max(5000),
  },
  unitOverrides: { file: 'unit-overrides.yaml', schema: z.array(UnitOverrideSchema).max(20_000) },
  nicknameSupplement: {
    file: 'nicknames-supplement.yaml',
    schema: z.array(NicknamePairSchema).max(5000),
  },
  snapshotSources: { file: 'snapshot-sources.yaml', schema: SnapshotSourcesFileSchema },
  timezones: { file: 'timezones.yaml', schema: TimezonesFileSchema },
  parties: { file: 'parties.yaml', schema: PartiesFileSchema },
  waveDates: { file: 'wave-dates.yaml', schema: WaveDatesSchema },
  training: { file: 'training.yaml', schema: TrainingFileSchema },
});

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null && !Object.isFrozen(value)) {
    for (const inner of Object.values(value)) {
      deepFreeze(inner);
    }
    Object.freeze(value);
  }
  return value;
}

async function load<T>(dir: string, file: string, schema: z.ZodType<T>): Promise<T> {
  return deepFreeze(await readYamlFile(join(dir, file), schema));
}

// The municipal roster registry is independently bounded like governing-bodies.yaml.
// It cannot override a general source id, host policy, or service mode.
export function generalSourceIndex(entries: readonly SourceEntry[]) {
  const ids = new Set(entries.map((e) => e.id));
  const hosts = new Set(entries.flatMap((e) => [hostOf(e.url), ...sourceHosts(e).map(spelling)]));
  return (site: Pick<ReviewedSite, 'key' | 'url'>) => {
    if (ids.has(site.key)) return true;
    let domain = hostOf(site.url);
    while (domain.includes('.')) {
      if (hosts.has(domain)) return true;
      domain = domain.slice(domain.indexOf('.') + 1);
    }
    return false;
  };
}
export function officerSources(entries: readonly SourceEntry[], sites: readonly ReviewedSite[]) {
  const collision = generalSourceIndex(entries);
  return sites.map((s) => {
    if (collision(s))
      throw new DataFileError([
        'data/official-sites.json: conflicting source id or host in sources.yaml',
      ]);
    const title = s.name.replace(/ township$/u, ' Township').replace(/ borough$/u, ' Borough');
    const publisher = title + ', ' + (s.state === 'MI' ? 'Michigan' : 'New Jersey');
    return SourceEntrySchema.parse({
      id: s.key,
      kind: 'crawl_host',
      name: title + ' officers',
      publisher,
      url: s.url,
      terms_url: s.terms,
      terms_read_on: s.terms ? s.checked : null,
      basis:
        'Official municipal roster. Screen linked terms before each read. Stop on restrictions or an unread policy.',
      licence_spdx: null,
      attribution: publisher,
      robots_checked_on: s.checked,
      ci_status: 'unknown',
      state: s.state,
      notes:
        'Path discovered via CivicPatch open-data (CC0). Read only the live official roster, excluding contacts and inferred dates.',
      cadence: 'weekly',
      schedule: { workflow: 'pipeline-local.yml', job: 'local-bodies', cron: '17 3 * * *' },
    });
  });
}

// The registry is read by several stages in a single job. Read the file on
// every call, but parse and validate an unchanged edition only once. Keep a
// single immutable entry. A replacement with the same length or mtime, a
// deletion and a malformed update are all visible on the very next call.
let lastSourceEdition: { readonly text: string; readonly rows: readonly SourceEntry[] } | undefined;

async function sourceRegister(dir: string): Promise<readonly SourceEntry[]> {
  const path = join(dir, REGISTER_FILES.sources.file);
  const text = await readFile(path, 'utf8');
  if (lastSourceEdition?.text === text) return lastSourceEdition.rows;
  const rows = deepFreeze(parseYamlWith(text, dataFileLabel(path), REGISTER_FILES.sources.schema));
  lastSourceEdition = { text, rows };
  return rows;
}

export async function loadSources(dir: string = dataDir()): Promise<readonly SourceEntry[]> {
  const base = await sourceRegister(dir);
  const sites = dir === dataDir() ? allSites : readOfficerSites(dir);
  return deepFreeze([...base, ...officerSources(base, sites)]);
}

export function loadPhotoTerms(dir: string = dataDir()): Promise<readonly PhotoTermsEntry[]> {
  return load(dir, REGISTER_FILES.photoTerms.file, REGISTER_FILES.photoTerms.schema);
}

export function loadStatewideWikidata(dir: string = dataDir()): Promise<StatewideWikidataFile> {
  return load(dir, REGISTER_FILES.statewideWikidata.file, REGISTER_FILES.statewideWikidata.schema);
}

export function loadGovernorTerms(dir: string = dataDir()): Promise<GovernorTermsFile> {
  return load(dir, REGISTER_FILES.governorTerms.file, REGISTER_FILES.governorTerms.schema);
}

export function loadBoundarySources(dir: string = dataDir()): Promise<readonly BoundarySource[]> {
  return load(dir, REGISTER_FILES.boundarySources.file, REGISTER_FILES.boundarySources.schema);
}

export function loadRegistries(dir: string = dataDir()): Promise<readonly RegistryEntry[]> {
  return load(dir, REGISTER_FILES.registries.file, REGISTER_FILES.registries.schema);
}

export function loadCoopEinOverrides(dir: string = dataDir()): Promise<readonly CoopEinOverride[]> {
  return load(dir, REGISTER_FILES.coopEinOverrides.file, REGISTER_FILES.coopEinOverrides.schema);
}

export function loadCountyNameOverrides(
  dir: string = dataDir(),
): Promise<readonly CountyNameOverride[]> {
  return load(
    dir,
    REGISTER_FILES.countyNameOverrides.file,
    REGISTER_FILES.countyNameOverrides.schema,
  );
}

export function loadUnitOverrides(dir: string = dataDir()): Promise<readonly UnitOverride[]> {
  return load(dir, REGISTER_FILES.unitOverrides.file, REGISTER_FILES.unitOverrides.schema);
}

export function loadNicknameSupplement(dir: string = dataDir()): Promise<readonly NicknamePair[]> {
  return load(
    dir,
    REGISTER_FILES.nicknameSupplement.file,
    REGISTER_FILES.nicknameSupplement.schema,
  );
}

export function loadSnapshotSources(dir: string = dataDir()): Promise<readonly SnapshotSource[]> {
  return load(dir, REGISTER_FILES.snapshotSources.file, REGISTER_FILES.snapshotSources.schema);
}

export function loadTimezones(dir: string = dataDir()): Promise<readonly TimezoneEntry[]> {
  return load(dir, REGISTER_FILES.timezones.file, REGISTER_FILES.timezones.schema);
}

export function loadParties(dir: string = dataDir()): Promise<PartiesFile> {
  return load(dir, REGISTER_FILES.parties.file, REGISTER_FILES.parties.schema);
}

export function loadWaveDates(dir: string = dataDir()): Promise<readonly WaveDateRow[]> {
  return load(dir, REGISTER_FILES.waveDates.file, REGISTER_FILES.waveDates.schema);
}

export function loadTraining(dir: string = dataDir()): Promise<readonly TrainingLinkRow[]> {
  return load(dir, REGISTER_FILES.training.file, REGISTER_FILES.training.schema);
}

// --- data/powers.yaml and data/issues.yaml (PIPE-data-powers, PIPE-data-issues) ---

const HexColorSchema = z.string().regex(/^#[0-9A-F]{6}$/, 'not an upper-case #RRGGBB color');

export const PowerRowSchema = z.strictObject({
  id: RefIdSchema,
  name: text(200),
  description: text(500),
  issues: z.array(RefIdSchema).min(1).max(19),
});
export type PowerRow = z.infer<typeof PowerRowSchema>;

export const IssueRowSchema = z.strictObject({
  id: RefIdSchema,
  name: text(200),
  sort: z.int().min(1).max(100),
  icon: RefIdSchema,
  color_light: HexColorSchema,
  color_dark: HexColorSchema,
});
export type IssueRow = z.infer<typeof IssueRowSchema>;

/** A list of rows keyed by `id`, each id once. */
function uniqueIds<T extends { id: string }>(row: z.ZodType<T>, max: number) {
  return z
    .array(row)
    .max(max)
    .superRefine((rows, ctx) => {
      const seen = new Set<string>();
      rows.forEach((entry, i) => {
        if (seen.has(entry.id)) {
          ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'duplicate id' });
        }
        seen.add(entry.id);
      });
    });
}

export const PowersFileSchema = uniqueIds(PowerRowSchema, 100);
export const IssuesFileSchema = uniqueIds(IssueRowSchema, 100);

export function loadPowers(dir: string = dataDir()): Promise<readonly PowerRow[]> {
  return load(dir, 'powers.yaml', PowersFileSchema);
}

export function loadIssues(dir: string = dataDir()): Promise<readonly IssueRow[]> {
  return load(dir, 'issues.yaml', IssuesFileSchema);
}

// --- data/power-phrases.yaml and data/search-synonyms.yaml (PIPE-data-phrases) ---

export const PowerPhrasesRowSchema = z.strictObject({
  power_id: RefIdSchema,
  phrases: z.array(text(200)).min(PHRASES_MIN).max(PHRASES_MAX),
});
export const PowerPhrasesFileSchema = z.array(PowerPhrasesRowSchema);
export const SearchSynonymRowSchema = z.strictObject({
  term: BSearchSynonymSchema.shape.term,
  expands_to: BSearchSynonymSchema.shape.expands_to,
});
export const SearchSynonymsFileSchema = z.array(SearchSynonymRowSchema);
export type PowerPhrasesRow = z.infer<typeof PowerPhrasesRowSchema>;
export type SearchSynonymRow = z.infer<typeof SearchSynonymRowSchema>;

const POWER_PHRASES_FILE = 'power-phrases.yaml';
const SEARCH_SYNONYMS_FILE = 'search-synonyms.yaml';

/** The power ids of the file against those of data/powers.yaml, in that file's order. */
function powerIdProblems(fileIds: readonly string[], powerIds: readonly string[]): string[] {
  const problems: string[] = [];
  const known = new Set(powerIds);
  const seen = new Set<string>();
  for (const id of fileIds) {
    if (!known.has(id)) {
      problems.push(`${id}: not a power of data/powers.yaml`);
    } else if (seen.has(id)) {
      problems.push(`${id}: listed twice`);
    }
    seen.add(id);
  }
  for (const id of powerIds) {
    if (!seen.has(id)) {
      problems.push(`${id}: missing`);
    }
  }
  if (problems.length === 0) {
    const at = fileIds.findIndex((id, i) => id !== powerIds[i]);
    if (at !== -1) {
      problems.push(
        `${fileIds[at] ?? ''}: out of order, row ${String(at + 1)} should be ${powerIds[at] ?? ''}`,
      );
    }
  }
  return problems;
}

/** Every rule of the phrase file against the power ids of data/powers.yaml; returns the problems found, empty when valid. */
export function checkPowerPhrases(
  rows: readonly PowerPhrasesRow[],
  powerIds: readonly string[],
): readonly string[] {
  const problems = powerIdProblems(
    rows.map((row) => row.power_id),
    powerIds,
  );
  const keys = new Map<string, string>();
  for (const row of rows) {
    const id = row.power_id;
    const seeds = SEED_PHRASES[id];
    if (seeds !== undefined && !seeds.every((seed, i) => row.phrases[i] === seed)) {
      problems.push(`${id}: the first three phrases are not its seed phrases`);
    }
    row.phrases.forEach((phrase, i) => {
      const where = `${id}: phrase ${String(i + 1)}`;
      const problem = phraseProblem(phrase);
      if (problem !== null) {
        problems.push(`${where}: ${problem}`);
      }
      const key = phraseKey(phrase);
      const first = keys.get(key);
      if (first !== undefined) {
        problems.push(`${where}: repeats ${first}`);
      } else {
        keys.set(key, where);
      }
    });
  }
  return problems;
}

export function checkSearchSynonyms(rows: readonly SearchSynonymRow[]): readonly string[] {
  const problems: string[] = [];
  const terms = new Set<string>();
  rows.forEach((row, i) => {
    const where = `row ${String(i + 1)} (${row.term})`;
    if (terms.has(row.term)) {
      problems.push(`${where}: the term is listed twice`);
    }
    terms.add(row.term);
    // A term may expand to itself; a value is listed once.
    if (new Set(row.expands_to).size !== row.expands_to.length) {
      problems.push(`${where}: expands_to repeats a value`);
    }
    const bundleRow = { source_key: row.term, term: row.term, expands_to: row.expands_to };
    if (!BSearchSynonymSchema.safeParse(bundleRow).success) {
      problems.push(`${where}: not a valid search_synonyms row`);
    }
  });
  return problems;
}

/** Throws the file's DataFileError, each problem prefixed by the file, when any is found. */
function refuseProblems(file: string, problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new DataFileError(problems.map((problem) => `data/${file}: ${problem}`));
  }
}

export async function loadPowerPhrases(
  dir: string = dataDir(),
): Promise<readonly PowerPhrasesRow[]> {
  const [rows, powers] = await Promise.all([
    readYamlFile(join(dir, POWER_PHRASES_FILE), PowerPhrasesFileSchema),
    loadPowers(dir),
  ]);
  refuseProblems(
    POWER_PHRASES_FILE,
    checkPowerPhrases(
      rows,
      powers.map((power) => power.id),
    ),
  );
  return deepFreeze(rows);
}

export async function loadSearchSynonyms(
  dir: string = dataDir(),
): Promise<readonly SearchSynonymRow[]> {
  const rows = await readYamlFile(join(dir, SEARCH_SYNONYMS_FILE), SearchSynonymsFileSchema);
  refuseProblems(SEARCH_SYNONYMS_FILE, checkSearchSynonyms(rows));
  return deepFreeze(rows);
}

// --- data/medsl-office-map.yaml (PIPE-data-registers, PIPE-results-money) ---

export const MedslOfficeMapRowSchema = z.strictObject({
  state: StateCodeSchema,
  office: text(200),
  office_type_id: RefIdSchema,
});
export const MedslOfficeMapFileSchema = z.array(MedslOfficeMapRowSchema);
export type MedslOfficeMapRow = z.infer<typeof MedslOfficeMapRowSchema>;

const MEDSL_OFFICE_MAP_FILE = 'medsl-office-map.yaml';
const OFFICE_TYPES_FILE = 'office-types.yaml';
const PIPELINE_STATE_CODES: ReadonlySet<string> = new Set(PIPELINE_STATES.map((row) => row.code));
const OfficeTypeIdsSchema = z.array(z.looseObject({ id: RefIdSchema }));

function byteCompare(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** True for an office string as MEDSL writes it after parsing: upper-case, single spaces, trimmed. */
function isMedslOfficeString(office: string): boolean {
  return office === office.toUpperCase() && office === office.trim() && !/ {2}|[^\S ]/.test(office);
}

/**
 * Every rule of the office map against the office type ids of data/office-types.yaml: a state of
 * the 51, an upper-case office string with single spaces, a known office type, each (state,
 * office) pair once, rows sorted by state, then office. Returns the problems, empty when valid.
 */
export function checkMedslOfficeMap(
  rows: readonly MedslOfficeMapRow[],
  officeTypeIds: ReadonlySet<string>,
): readonly string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  rows.forEach((row, i) => {
    const where = `row ${String(i + 1)} (${row.state})`;
    if (!PIPELINE_STATE_CODES.has(row.state)) {
      problems.push(`${where}: not one of the 50 states or DC`);
    }
    if (!isMedslOfficeString(row.office)) {
      problems.push(`${where}: the office is not upper-case with single spaces`);
    }
    if (!officeTypeIds.has(row.office_type_id)) {
      problems.push(
        `${where}: ${row.office_type_id} is not an office type of data/office-types.yaml`,
      );
    }
    const pair = `${row.state}|${row.office}`;
    if (seen.has(pair)) {
      problems.push(`${where}: the state and office pair is listed twice`);
    }
    seen.add(pair);
    const previous = rows[i - 1];
    if (
      previous !== undefined &&
      (byteCompare(previous.state, row.state) > 0 ||
        (previous.state === row.state && byteCompare(previous.office, row.office) > 0))
    ) {
      problems.push(`${where}: out of order; rows are sorted by state, then office`);
    }
  });
  return problems;
}

/** The ids of data/office-types.yaml. */
async function loadOfficeTypeIds(dir: string): Promise<ReadonlySet<string>> {
  const rows = await readYamlFile(join(dir, OFFICE_TYPES_FILE), OfficeTypeIdsSchema);
  return new Set(rows.map((row) => row.id));
}

export async function loadMedslOfficeMap(
  dir: string = dataDir(),
): Promise<readonly MedslOfficeMapRow[]> {
  const [rows, officeTypeIds] = await Promise.all([
    readYamlFile(join(dir, MEDSL_OFFICE_MAP_FILE), MedslOfficeMapFileSchema),
    loadOfficeTypeIds(dir),
  ]);
  refuseProblems(MEDSL_OFFICE_MAP_FILE, checkMedslOfficeMap(rows, officeTypeIds));
  return deepFreeze(rows);
}

// --- data/electoral-votes.yaml (PIPE-data-registers, PIPE-known-bodies step 4b) ---

/** The electors of all the States and the District together, 2020 apportionment (A2). */
export const ELECTORS_TOTAL = 538;
/** Each State's electors beyond its House seats: its two Senators (Article II, Section 1). */
const SENATORS_PER_STATE = 2;
/** The District's electors (Amendment XXIII). */
const DC_ELECTORS_COUNT = 3;

const CitedPageSchema = z.strictObject({
  source_url: SafeUrlSchema,
  quote: text(2000),
});

export const ElectoralVotesRowSchema = z.strictObject({
  state: StateCodeSchema,
  house_seats: z.int().min(0).max(60),
  electoral_votes: z.int().min(1).max(60),
});
export type ElectoralVotesRow = z.infer<typeof ElectoralVotesRowSchema>;

export const ElectoralVotesFileSchema = z.strictObject({
  apportionment: z.strictObject({
    census_year: z.int().min(1790).max(2200),
    source_url: SafeUrlSchema,
    quote: text(2000),
    citation: text(300),
    checked_against: CitedPageSchema,
  }),
  states: z.array(ElectoralVotesRowSchema).max(100),
});
export type ElectoralVotesFile = z.infer<typeof ElectoralVotesFileSchema>;

const ELECTORAL_VOTES_FILE = 'electoral-votes.yaml';

/**
 * Every rule of the register: each of the 50 states and DC exactly once, a State's electors its
 * House seats plus two, the District's three with no House seat, and 538 in all. Returns the
 * problems, empty when valid.
 */
export function checkElectoralVotes(file: ElectoralVotesFile): readonly string[] {
  const problems: string[] = [];
  const seen = new Set<string>();
  let total = 0;
  file.states.forEach((row, i) => {
    const where = `states[${String(i)}] (${row.state})`;
    if (!PIPELINE_STATE_CODES.has(row.state)) {
      problems.push(`${where}: not one of the 50 states or DC`);
    }
    if (seen.has(row.state)) {
      problems.push(`${where}: the state is listed twice`);
    }
    seen.add(row.state);
    if (row.state === 'DC') {
      if (row.house_seats !== 0 || row.electoral_votes !== DC_ELECTORS_COUNT) {
        problems.push(
          `${where}: the District has no House seat and ${String(DC_ELECTORS_COUNT)} electors`,
        );
      }
    } else if (row.electoral_votes !== row.house_seats + SENATORS_PER_STATE) {
      problems.push(
        `${where}: electoral_votes ${String(row.electoral_votes)} is not house_seats ${String(row.house_seats)} + ${String(SENATORS_PER_STATE)}`,
      );
    }
    total += row.electoral_votes;
  });
  const missing = [...PIPELINE_STATE_CODES].filter((code) => !seen.has(code));
  if (missing.length > 0) {
    problems.push(`states: no row for ${missing.join(', ')}`);
  }
  if (total !== ELECTORS_TOTAL) {
    problems.push(`states: the electors sum to ${String(total)}, not ${String(ELECTORS_TOTAL)}`);
  }
  return problems;
}

/** The register, validated by its schema and `checkElectoralVotes`; throws DataFileError. */
export async function loadElectoralVotes(dir: string = dataDir()): Promise<ElectoralVotesFile> {
  const file = await readYamlFile(join(dir, ELECTORAL_VOTES_FILE), ElectoralVotesFileSchema);
  refuseProblems(ELECTORAL_VOTES_FILE, checkElectoralVotes(file));
  return deepFreeze(file);
}

// --- data/precinct-rollout.yaml (PIPE-data-registers, PIPE-precincts) ---

/** The states admitted to precinct party seats, in rollout order (PIPE-bundle-writer's precinct ramp). */
export const PrecinctRolloutSchema = z
  .array(z.strictObject({ state: StateCodeSchema }))
  .max(PIPELINE_STATES.length)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.state)) {
        ctx.addIssue({ code: 'custom', path: [i, 'state'], message: 'the state is listed twice' });
      }
      seen.add(row.state);
    });
  });
export type PrecinctRolloutRow = z.infer<typeof PrecinctRolloutSchema>[number];

const PRECINCT_ROLLOUT_FILE = 'precinct-rollout.yaml';

/** The two party committee fields that make a state a precinct-seat state (D-318). */
const PrecinctSeatFieldsSchema = z.looseObject({
  party_committee: z
    .looseObject({
      selection: z.looseObject({ value: z.unknown() }).nullish(),
      unit: z.unknown(),
    })
    .nullish(),
});

/**
 * The text that holds a template's `party_committee`: a template file, or the `party` fragment of a
 * template folder, the one fragment that may carry the key; null for a folder without that fragment.
 */
async function partyCommitteeText(path: string): Promise<string | null> {
  if (!(await isTemplateFolder(path))) {
    return readFile(path, 'utf8');
  }
  const fragment = join(path, fragmentFileName('party'));
  return existsSync(fragment) ? readFile(fragment, 'utf8') : null;
}

/**
 * Of `states`, those whose template under `templatesDir` elects party committee seats by precinct
 * on the primary ballot (`party_committee.selection` `primary_ballot`, `unit` `precinct`). A state
 * with no template is not one. Only the templates of `states` are read.
 */
export async function precinctSeatStates(
  templatesDir: string,
  states: readonly string[],
): Promise<ReadonlySet<string>> {
  const wanted = new Set(states);
  const out = new Set<string>();
  for (const file of await listTemplateFiles(templatesDir)) {
    if (!wanted.has(file.state)) {
      continue;
    }
    const text = await partyCommitteeText(file.path);
    if (text === null) {
      continue;
    }
    const committee = parseYamlWith(
      text,
      `data/templates/${file.state.toLowerCase()}`,
      PrecinctSeatFieldsSchema,
    ).party_committee;
    if (committee?.selection?.value === 'primary_ballot' && committee.unit === 'precinct') {
      out.add(file.state);
    }
  }
  return out;
}

/** Every row whose state is not a precinct-seat state, as problems; empty when valid. */
export function checkPrecinctRollout(
  rows: readonly PrecinctRolloutRow[],
  precinctStates: ReadonlySet<string>,
): readonly string[] {
  const problems: string[] = [];
  rows.forEach((row, i) => {
    if (!precinctStates.has(row.state)) {
      problems.push(
        `[${String(i)}] (${row.state}): the state's template does not elect precinct committee seats on the primary ballot`,
      );
    }
  });
  return problems;
}

/**
 * The rollout, validated by its schema and against the templates of its states (PIPE-precincts);
 * throws DataFileError.
 */
export async function loadPrecinctRollout(
  dir: string = dataDir(),
  templatesDir: string = join(dir, 'templates'),
): Promise<readonly PrecinctRolloutRow[]> {
  const rows = await readYamlFile(join(dir, PRECINCT_ROLLOUT_FILE), PrecinctRolloutSchema);
  const precinctStates = await precinctSeatStates(
    templatesDir,
    rows.map((row) => row.state),
  );
  refuseProblems(PRECINCT_ROLLOUT_FILE, checkPrecinctRollout(rows, precinctStates));
  return deepFreeze(rows);
}

// --- data/records/executive-action-issues.yaml (DATA-records-executive-action-issues) ---

const EXECUTIVE_ACTION_ISSUES_FILE = join('records', 'executive-action-issues.yaml');

/** One rule: every action of `kind` is tied to `issue`, on the statute `basis` names (method `rule`). */
export const ExecutiveActionIssueEntrySchema = z.strictObject({
  id: ExecutiveRuleIdSchema,
  // Only the kinds whose act has a subject a statute fixes.
  kind: z.enum(EXECUTIVE_RULE_KINDS),
  issue: z.enum(ISSUE_IDS),
  basis: text(300)
    .refine((value) => value.length >= 20, 'a basis is 20 to 300 characters')
    .refine(
      (value) => !value.includes('\n') && value.endsWith('.'),
      'a basis is one sentence ending in a full stop',
    ),
  written_on: IsoDateSchema,
});
export type ExecutiveActionIssueEntry = z.infer<typeof ExecutiveActionIssueEntrySchema>;

export const ExecutiveActionIssuesFileSchema = z
  .array(ExecutiveActionIssueEntrySchema)
  .max(100)
  .superRefine((rows, ctx) => {
    const ids = new Set<string>();
    const pairs = new Set<string>();
    rows.forEach((row, i) => {
      if (ids.has(row.id)) {
        ctx.addIssue({ code: 'custom', path: [i, 'id'], message: 'duplicate id' });
      }
      ids.add(row.id);
      const pair = `${row.kind}\n${row.issue}`;
      if (pairs.has(pair)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'issue'],
          message: 'one entry per kind and issue',
        });
      }
      pairs.add(pair);
    });
  });
export type ExecutiveActionIssuesFile = z.infer<typeof ExecutiveActionIssuesFileSchema>;

/**
 * `<dir>/records/executive-action-issues.yaml`, or null when absent. A placeholder anywhere fails
 * the file unless it is under `__fixtures__/`.
 */
export function loadExecutiveActionIssuesSync(dir: string): ExecutiveActionIssuesFile | null {
  const path = join(dir, EXECUTIVE_ACTION_ISSUES_FILE);
  const textValue = readIfPresentSync(path);
  return textValue === null
    ? null
    : deepFreeze(parseDataFile(textValue, path, ExecutiveActionIssuesFileSchema));
}

export function loadExecutiveActionIssues(
  dir: string = dataDir(),
): Promise<ExecutiveActionIssuesFile | null> {
  return Promise.resolve().then(() => loadExecutiveActionIssuesSync(dir));
}

// --- data/funding/ (DATA-funding-*) ---

export {
  DisplayNamesFileSchema,
  FUNDING_FILES,
  Form3lThresholdsFileSchema,
  FundingScopesFileSchema,
  FundingTopicsFileSchema,
  IdentityTermsFileSchema,
  GroupsFileSchema,
  HeldSpendersFileSchema,
  LdaRegistrantsFileSchema,
  LinksFileSchema,
  PlatformsFileSchema,
  RowCorrectionsFileSchema,
  RuleMFileSchema,
  SenateSpecialElectionsFileSchema,
  StateDonorsFileSchema,
  TolerancesFileSchema,
  checkDisplayNames,
  form3lThresholdFor,
  loadFundingDir,
  loadFundingFiles,
} from './data-files-funding.ts';
export type {
  DisplayNameEntry,
  DisplayNameFinding,
  Form3lThreshold,
  Form3lThresholdsFile,
  FundingFiles,
  FundingTopicsFile,
  GroupEntry,
  IdentityTermsFile,
  HeldSpenderEntry,
  LdaRegistrantEntry,
  LdaRegistrantsFile,
  LinkEntry,
  PlatformEntry,
  RowCorrection,
  SenateSpecialElection,
  StateDonorsFile,
  ToleranceEntry,
  TopicDecision,
} from './data-files-funding.ts';

// --- data/rubric/ and data/records/ (DATA-rubric, DATA-records-*) ---

export {
  FAIRNESS_ISSUES,
  FORBIDDEN_SCAN_TERMS,
  LABEL_OVERRIDE_REASONS,
  LabelOverridesFileSchema,
  LegistarClientsFileSchema,
  LegistarExecutiveActionsSchema,
  LocalSalienceFileSchema,
  MotionRulesFileSchema,
  OwnWordsSourcesFileSchema,
  PriorOfficeFileSchema,
  RULE_FILE_MISSING,
  RecordsAliasesFileSchema,
  RecordsAuditsFileSchema,
  RecordsBodiesFileSchema,
  RecordsCorrectionsFileSchema,
  RecordsFairnessFileSchema,
  RubricFileSchema,
  RubricMoneyBlockSchema,
  ScanTermSchema,
  ScreenKeywordsFileSchema,
  auditBodyKeyOfStem,
  checkRecordsFiles,
  isPlaceholder,
  loadRecordsDir,
  loadRecordsFiles,
  loadRubricFilesSync,
  parseDataYaml,
  validateRecordsDir,
} from './data-files-records.ts';
export type {
  DataFileFinding,
  LabelOverrideEntry,
  LabelOverridesFile,
  LegistarClientsFile,
  LegistarExecutiveActions,
  LoadedRecordsFiles,
  LocalSalienceFile,
  MotionRulesFile,
  OwnWordsSourcesEntry,
  OwnWordsSourcesFile,
  PriorOfficeFile,
  RecordsAliasesFile,
  RecordsAuditsFile,
  RecordsBodiesFile,
  RecordsBodyEntry,
  RecordsCheckContext,
  RecordsCorrectionEntry,
  RecordsCorrectionsFile,
  RecordsFairnessFile,
  RecordsFiles,
  RubricFile,
  ScreenKeywordsFile,
} from './data-files-records.ts';

// --- DATA-funding-state-donors' categories against the donor scheme (D-946) ---

/**
 * Every `category` a state donor carries is a published code of the donor scheme of kind industry
 * or interest group. Problems name the file and the path, never a value.
 */
export function stateDonorCategoryProblems(
  stateDonors: ReadonlyMap<string, StateDonorsFile>,
  scheme: readonly { readonly code: string; readonly kind: string }[],
): string[] {
  const kinds = new Map(scheme.map((category) => [category.code, category.kind]));
  const problems: string[] = [];
  for (const [state, file] of [...stateDonors].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) {
    file.donors.forEach((donor, i) => {
      if (donor.category === undefined) return;
      const kind = kinds.get(donor.category);
      if (kind !== 'industry' && kind !== 'interest_group') {
        problems.push(
          `data/funding/states/${state}/donors.yaml: donors.${String(i)}.category: not an industry or interest group of the donor scheme`,
        );
      }
    });
  }
  return problems;
}

/**
 * The start-of-command check of the state donors' categories: with no funding folder, or no donor
 * carrying a category, there is nothing to check; the files' own problems are their loaders'.
 */
export async function checkStateDonorCategories(dir: string = dataDir()): Promise<void> {
  await Promise.resolve();
  if (!existsSync(join(dir, 'funding'))) return;
  let stateDonors: ReadonlyMap<string, StateDonorsFile>;
  try {
    stateDonors = loadFundingFolder(dir).stateDonors;
  } catch (error) {
    if (error instanceof DataFileError) return;
    throw error;
  }
  const carrying = [...stateDonors.values()].some((file) =>
    file.donors.some((donor) => donor.category !== undefined),
  );
  if (!carrying) return;
  const path = join(dir, DONOR_CATEGORIES_FILE);
  if (!existsSync(path)) {
    throw new DataFileError([`${dataFileLabel(path)}: missing`]);
  }
  const scheme = parseDataFile(readFileSync(path, 'utf8'), path, DonorCategoriesFileSchema);
  const problems = stateDonorCategoryProblems(stateDonors, scheme.categories);
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
}

// --- data/bundle-withholds.yaml ---

export const BUNDLE_WITHHOLDS_FILE = 'bundle-withholds.yaml';

/** One temporary leaf-table file withhold with an automatic UTC expiry date. */
export const BundleWithholdSchema = z.strictObject({
  file: z.enum(WITHHOLDABLE),
  reason: text(500),
  expires_on: CalendarDateSchema,
});
export type BundleWithhold = z.infer<typeof BundleWithholdSchema>;

export const BundleWithholdsFileSchema = z
  .array(BundleWithholdSchema)
  .max(WITHHOLDABLE.length)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.file)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'file'],
          message: 'duplicate withheld file',
        });
      }
      seen.add(row.file);
    });
  });
export type BundleWithholdsFile = z.infer<typeof BundleWithholdsFileSchema>;

/** Loads `<dir>/bundle-withholds.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadBundleWithholds(
  dir: string = dataDir(),
): Promise<readonly BundleWithhold[]> {
  const path = join(dir, BUNDLE_WITHHOLDS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, BundleWithholdsFileSchema);
  return deepFreeze(rows);
}

/** Returns only entries whose `expires_on` is on or after `todayUtc` (`YYYY-MM-DD`). */
export function activeBundleWithholds(
  entries: readonly BundleWithhold[],
  todayUtc: string,
): readonly BundleWithhold[] {
  return entries.filter((entry) => entry.expires_on >= todayUtc);
}

// --- data/special-elections.yaml ---

export const SPECIAL_ELECTIONS_FILE = 'special-elections.yaml';

export const SpecialElectionTargetSchema = z
  .strictObject({
    office_slug: SlugSchema.optional(),
    office_type_id: RefIdSchema,
    district_key: SourceKeySchema.optional(),
    jurisdiction_name: text(200).optional(),
    jurisdiction_kind: z
      .enum(['state', 'county', 'city', 'township', 'school_district', 'special_district'])
      .optional(),
    seat_label: text(120).optional(),
    template_key: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/)
      .optional(),
    all_seats: z.boolean().optional(),
  })
  .refine(
    (target) =>
      target.office_slug !== undefined ||
      target.district_key !== undefined ||
      target.jurisdiction_name !== undefined ||
      target.template_key !== undefined,
    'target needs office_slug, district_key, jurisdiction_name, or template_key',
  );
export type SpecialElectionTarget = z.infer<typeof SpecialElectionTargetSchema>;

export const SpecialElectionFilingSchema = z
  .strictObject({
    track: TrackSchema,
    opens_on: CalendarDateSchema.nullable(),
    closes_on: CalendarDateSchema.nullable(),
    closes_time: LocalTimeSchema.nullable().default(null),
    petition_opens: CalendarDateSchema.nullable().default(null),
    petition_due: CalendarDateSchema.nullable().default(null),
    fee_cents: z.int().min(0).nullable().default(null),
    signatures: z.int().min(0).nullable().default(null),
    where_to_file: text(500).nullable().default(null),
    basis: z.enum(['scraped', 'computed', 'both']).default('scraped'),
    rule_citation: text(300).nullable().default(null),
  })
  .refine(
    (filing) =>
      filing.opens_on === null || filing.closes_on === null || filing.opens_on <= filing.closes_on,
    'opens_on must be on or before closes_on',
  )
  .refine(
    (filing) => filing.closes_time === null || filing.closes_on !== null,
    'closes_time requires closes_on',
  )
  .refine(
    (filing) =>
      filing.petition_opens === null ||
      filing.petition_due === null ||
      filing.petition_opens <= filing.petition_due,
    'petition_opens must be on or before petition_due',
  );
export type SpecialElectionFiling = z.infer<typeof SpecialElectionFilingSchema>;

export const SpecialElectionEntrySchema = z
  .strictObject({
    id: RegisterIdSchema,
    state: StateCodeSchema,
    kind: z.enum(['special', 'general', 'primary']).default('special'),
    election_date: CalendarDateSchema.nullable(),
    primary_date: CalendarDateSchema.nullable().default(null),
    primary_conditional: z.boolean().default(false),
    party: PartySchema.nullable().default(null),
    elects_outright: z.boolean().default(true),
    vacant: z.boolean().optional(),
    term_end: CalendarDateSchema.nullable().default(null),
    seats: z.int().min(1).max(100).nullable().default(null),
    target: SpecialElectionTargetSchema,
    filing: z.array(SpecialElectionFilingSchema).max(5).default([]),
    source_url: SafeUrlSchema,
    quote: text(2000),
    rule_citation: text(300).nullable().default(null),
    verified_on: CalendarDateSchema,
    notes: text(1000).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (entry.election_date === null) {
      if (entry.primary_date !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['primary_date'],
          message: 'primary_date requires election_date',
        });
      }
      if (!entry.filing.some((f) => f.closes_on !== null || f.petition_due !== null)) {
        ctx.addIssue({
          code: 'custom',
          path: ['election_date'],
          message: 'election_date may be null only when a filing or petition deadline is given',
        });
      }
    } else if (entry.primary_date !== null && entry.primary_date > entry.election_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['primary_date'],
        message: 'primary_date must be on or before election_date',
      });
    }
    const seenTracks = new Set<string>();
    const earliestElection = entry.primary_date ?? entry.election_date;
    entry.filing.forEach((filing, i) => {
      if (seenTracks.has(filing.track)) {
        ctx.addIssue({
          code: 'custom',
          path: ['filing', i, 'track'],
          message: 'duplicate filing track for special election',
        });
      }
      seenTracks.add(filing.track);
      if (
        earliestElection !== null &&
        filing.closes_on !== null &&
        filing.closes_on > earliestElection
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['filing', i, 'closes_on'],
          message: 'closes_on must be on or before election date',
        });
      }
      if (
        earliestElection !== null &&
        filing.petition_due !== null &&
        filing.petition_due > earliestElection
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['filing', i, 'petition_due'],
          message: 'petition_due must be on or before election date',
        });
      }
    });
  });
export type SpecialElectionEntry = z.infer<typeof SpecialElectionEntrySchema>;

export const SpecialElectionsFileSchema = z
  .array(SpecialElectionEntrySchema)
  .max(5000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: 'duplicate special election id',
        });
      }
      seen.add(row.id);
    });
  });
export type SpecialElectionsFile = z.infer<typeof SpecialElectionsFileSchema>;

/** Loads `<dir>/special-elections.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadSpecialElections(
  dir: string = dataDir(),
): Promise<readonly SpecialElectionEntry[]> {
  const path = join(dir, SPECIAL_ELECTIONS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, SpecialElectionsFileSchema);
  return deepFreeze(rows);
}

export const WHOLE_UNIT_DISTRICTS_FILE = 'whole-unit-districts.yaml';

export const WholeUnitDistrictEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    unit_geoid: z
      .string()
      .regex(/^\d{5,7}$/, 'not a five-to-seven-digit unit GEOID')
      .optional(),
    jurisdiction_key: SourceKeySchema.optional(),
    office_type: RefIdSchema.max(60),
    unit_name: text(200),
    source_url: SafeUrlSchema,
    verified_on: IsoDateSchema,
    note: text(500).optional(),
  })
  .refine(
    (entry) => entry.unit_geoid !== undefined || entry.jurisdiction_key !== undefined,
    'set at least one of unit_geoid or jurisdiction_key',
  );
export type WholeUnitDistrictEntry = z.infer<typeof WholeUnitDistrictEntrySchema>;

export const WholeUnitDistrictsFileSchema = z.array(WholeUnitDistrictEntrySchema).max(2000);

/** Loads `<dir>/whole-unit-districts.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadWholeUnitDistricts(
  dir: string = dataDir(),
): Promise<readonly WholeUnitDistrictEntry[]> {
  const path = join(dir, WHOLE_UNIT_DISTRICTS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, WholeUnitDistrictsFileSchema);
  return deepFreeze(rows);
}

// --- data/winner-holds.yaml ---

export const WINNER_HOLDS_FILE = 'winner-holds.yaml';

export const WinnerHoldReasonSchema = z.enum([
  'resigned',
  'declined',
  'ineligible',
  'voided',
  'disqualified',
  'recalled',
]);
export type WinnerHoldReason = z.infer<typeof WinnerHoldReasonSchema>;

export const WinnerHoldEntrySchema = z
  .strictObject({
    id: RegisterIdSchema,
    state: StateCodeSchema,
    office_slug: SlugSchema.optional(),
    office_type_id: RefIdSchema.optional(),
    district_key: SourceKeySchema.optional(),
    title_pattern: text(200).optional(),
    winner_name: text(200),
    effective_on: CalendarDateSchema.optional(),
    election_date: CalendarDateSchema.nullable(),
    recalled_on: CalendarDateSchema.optional(),
    reason: WinnerHoldReasonSchema,
    source_url: SafeUrlSchema,
    quote: text(2000),
    verified_on: CalendarDateSchema,
    next_look: CalendarDateSchema,
    notes: text(1000).nullable().default(null),
  })
  .refine(
    (entry) =>
      entry.office_slug !== undefined ||
      entry.district_key !== undefined ||
      entry.title_pattern !== undefined,
    'set at least one of office_slug, district_key, or title_pattern',
  )
  .refine(
    (entry) => entry.election_date !== null || entry.recalled_on !== undefined,
    'election_date may be null only when recalled_on is set',
  );
export type WinnerHoldEntry = z.infer<typeof WinnerHoldEntrySchema>;

export const WinnerHoldsFileSchema = z
  .array(WinnerHoldEntrySchema)
  .max(1000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: 'duplicate winner hold id',
        });
      }
      seen.add(row.id);
    });
  });
export type WinnerHoldsFile = z.infer<typeof WinnerHoldsFileSchema>;

/** Loads `<dir>/winner-holds.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadWinnerHolds(
  dir: string = dataDir(),
): Promise<readonly WinnerHoldEntry[]> {
  const path = join(dir, WINNER_HOLDS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, WinnerHoldsFileSchema);
  return deepFreeze(rows);
}

// --- data/verified-holder-changes.yaml ---

export const VERIFIED_HOLDER_CHANGES_FILE = 'verified-holder-changes.yaml';

export const VerifiedHolderChangeKindSchema = z.enum([
  'appointment',
  'special_winner',
  'regular_winner',
  'vacancy',
]);
export type VerifiedHolderChangeKind = z.infer<typeof VerifiedHolderChangeKindSchema>;

export const VerifiedHolderChangeEntrySchema = z
  .strictObject({
    id: RegisterIdSchema,
    state: StateCodeSchema,
    kind: VerifiedHolderChangeKindSchema,
    office_slug: SlugSchema.optional(),
    office_type_id: RefIdSchema.optional(),
    office_template: RefIdSchema.optional(),
    district_key: SourceKeySchema.optional(),
    seat_label: text(120).nullable().default(null),
    holder_name: text(200).nullable().default(null),
    party: PartySchema.nullable().default(null),
    effective_on: CalendarDateSchema,
    term_end: CalendarDateSchema.nullable().default(null),
    until: CalendarDateSchema.nullable().default(null),
    source_url: SafeUrlSchema,
    quote: text(2000),
    rule_citation: text(300).nullable().default(null),
    verified_on: CalendarDateSchema,
    next_look: CalendarDateSchema,
    notes: text(1000).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (
      entry.office_slug === undefined &&
      entry.district_key === undefined &&
      entry.office_template === undefined
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['office_slug'],
        message: 'set at least one of office_slug, district_key, or office_template',
      });
    }
    if (entry.kind === 'vacancy') {
      if (entry.holder_name !== null) {
        ctx.addIssue({
          code: 'custom',
          path: ['holder_name'],
          message: 'vacancy entries must leave holder_name null',
        });
      }
    } else if (entry.holder_name === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['holder_name'],
        message: 'appointment, special_winner, and regular_winner entries require holder_name',
      });
    }
    if (entry.until !== null && entry.until < entry.effective_on) {
      ctx.addIssue({
        code: 'custom',
        path: ['until'],
        message: 'until must be on or after effective_on',
      });
    }
    if (entry.term_end !== null && entry.term_end < entry.effective_on) {
      ctx.addIssue({
        code: 'custom',
        path: ['term_end'],
        message: 'term_end must be on or after effective_on',
      });
    }
  });
export type VerifiedHolderChangeEntry = z.infer<typeof VerifiedHolderChangeEntrySchema>;

export const VerifiedHolderChangesFileSchema = z
  .array(VerifiedHolderChangeEntrySchema)
  .max(2000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: 'duplicate verified holder change id',
        });
      }
      seen.add(row.id);
    });
  });
export type VerifiedHolderChangesFile = z.infer<typeof VerifiedHolderChangesFileSchema>;

/** Loads `<dir>/verified-holder-changes.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadVerifiedHolderChanges(
  dir: string = dataDir(),
): Promise<readonly VerifiedHolderChangeEntry[]> {
  const path = join(dir, VERIFIED_HOLDER_CHANGES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, VerifiedHolderChangesFileSchema);
  return deepFreeze(rows);
}

// --- data/unopposed-rules.csv ---

export const UNOPPOSED_RULES_FILE = 'unopposed-rules.csv';

export const UnopposedRuleClassSchema = z.enum(['A', 'B', 'C', 'D']);
export type UnopposedRuleClass = z.infer<typeof UnopposedRuleClassSchema>;

export const UnopposedRuleOfficeLevelSchema = z.enum([
  'all',
  'state',
  'county',
  'municipal',
  'school',
  'special_district',
  'party_committee',
  'judicial',
]);
export type UnopposedRuleOfficeLevel = z.infer<typeof UnopposedRuleOfficeLevelSchema>;

export const UnopposedRulePolicySchema = z.enum([
  'off_ballot_declared',
  'off_ballot_if_local_vote',
  'on_ballot',
  'writein_can_beat',
]);

export const UnopposedRuleVerificationSchema = z.enum([
  'verified_statute',
  'verified_official_manual',
  'verified_search_text',
  'unverified_hold',
]);

const UnopposedRuleCsvRowSchema = z
  .strictObject({
    state: StateCodeSchema,
    scope: text(200),
    office_levels: z
      .string()
      .min(1)
      .transform((raw, ctx) => {
        const levels = raw
          .split('|')
          .map((token) => token.trim())
          .filter((token) => token !== '');
        if (levels.length === 0) {
          ctx.addIssue({ code: 'custom', message: 'office_levels must name at least one level' });
          return z.NEVER;
        }
        const parsed: UnopposedRuleOfficeLevel[] = [];
        for (const token of levels) {
          const check = UnopposedRuleOfficeLevelSchema.safeParse(token);
          if (!check.success) {
            ctx.addIssue({
              code: 'custom',
              message: `unknown office level "${token}"`,
            });
            return z.NEVER;
          }
          parsed.push(check.data);
        }
        return parsed;
      }),
    rule_class: UnopposedRuleClassSchema,
    policy: UnopposedRulePolicySchema,
    on_ballot: z.enum(['yes', 'no', 'primary_only']),
    write_in_rule: text(300),
    winner_is_certain_from: text(300),
    minimum_votes: z.enum(['none', 'one_vote', 'one_vote_primary']),
    exceptions: z.string().max(600),
    statute: text(300),
    statute_url: z.union([z.literal(''), SafeUrlSchema]),
    verification_status: UnopposedRuleVerificationSchema,
    evidence_paper: text(300),
    publisher: text(300),
  })
  .superRefine((row, ctx) => {
    if (
      (row.rule_class === 'C' || row.rule_class === 'D') &&
      (row.policy === 'off_ballot_declared' || row.policy === 'off_ballot_if_local_vote')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['policy'],
        message: 'Class C/D write-in or unverified rules must never permit off-ballot seating',
      });
    }
    if (row.rule_class === 'A' && row.on_ballot === 'yes') {
      ctx.addIssue({
        code: 'custom',
        path: ['on_ballot'],
        message: 'Class A off-ballot rules must set on_ballot to no or primary_only',
      });
    }
  });

export type UnopposedRuleRow = z.infer<typeof UnopposedRuleCsvRowSchema>;

/** Loads `<dir>/unopposed-rules.csv`, or an empty list when absent; throws DataFileError on invalid rows. */
export async function loadUnopposedRules(
  dir: string = dataDir(),
): Promise<readonly UnopposedRuleRow[]> {
  const path = join(dir, UNOPPOSED_RULES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const raw = await readFile(path, 'utf8');
  const records = parseCsv<Record<string, string>>(raw.replace(/^\uFEFF/u, ''), {
    columns: true,
    skip_empty_lines: true,
    trim: true,
  });
  const rows: UnopposedRuleRow[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  records.forEach((record, index) => {
    const parsed = UnopposedRuleCsvRowSchema.safeParse(record);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = issue.path.length > 0 ? `.${issue.path.join('.')}` : '';
        problems.push(`${dataFileLabel(path)}: [${String(index)}]${field} ${issue.message}`);
      }
      return;
    }
    const key = `${parsed.data.state}|${parsed.data.scope.toLowerCase()}`;
    if (seen.has(key)) {
      problems.push(`${dataFileLabel(path)}: [${String(index)}] duplicate rule for ${key}`);
      return;
    }
    seen.add(key);
    rows.push(parsed.data);
  });
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
  return deepFreeze(rows);
}

export {
  PRECINCT_MAPS_FILE,
  PrecinctMapEntrySchema,
  PrecinctMapsSchema,
  checkPrecinctMaps,
  loadPrecinctMaps,
  precinctMapForState,
};
export type { CountyFipsMode, PrecinctMapEntry, PrecinctMapFormat };

export {
  PARTIAL_TERM_RULES,
  SessionStartEntrySchema,
  TERM_LIMITS_DIR,
  TermLimitMemberEntrySchema,
  TermLimitPublicationSchema,
  TermLimitRuleEntrySchema,
  TermLimitsFileSchema,
  loadTermLimitsDirSync,
  loadTermLimitsFile,
  loadTermLimitsFileSync,
  validateTermLimitsDir,
} from './data-files-term-limits.ts';
export type {
  PartialTermRule,
  SessionStartEntry,
  TermLimitMemberEntry,
  TermLimitPublication,
  TermLimitRuleEntry,
  TermLimitsFile,
} from './data-files-term-limits.ts';
// --- data/county-local-directories.yaml ---

export const COUNTY_LOCAL_DIRECTORIES_FILE = 'county-local-directories.yaml';

export const COUNTY_DIRECTORY_SHAPES = [
  'table',
  'voter_report',
  'block',
  'inline',
  'place_blocks',
  'staff_cards',
  'town_pages',
  'il_county_book',
  'mi_wi_county_book',
  'plains_county_book',
  'waseca_directory',
  'oh_county_book',
  'midwest_local_book',
  'cell_book',
  'mo_local_book',
  'ca_voter_feed',
  'ca_registrar_directory',
  'fl_soe_directory',
  'midatlantic_local_directory',
  'south_local_directory',
  'id_or_local_directory',
  'nj_county_directory',
  'wy_budget_forms',
  'wy_county_directory',
  'pa_county_directory',
  'tx_county_tax_directory',
  'county_town_pages',
  'wi_green_directory_pdf',
] as const;
export type CountyDirectoryShape = (typeof COUNTY_DIRECTORY_SHAPES)[number];

export const COUNTY_DIRECTORY_FORMATS = [
  'html',
  'pdf',
  'xlsx',
  'xls',
  'doc',
  'docx',
  'csv',
  'json',
] as const;
export type CountyDirectoryFormat = (typeof COUNTY_DIRECTORY_FORMATS)[number];

export const COUNTY_TERM_DATE_ORDERS = ['after_name', 'before_name', 'same_line', 'none'] as const;
export type CountyTermDateOrder = (typeof COUNTY_TERM_DATE_ORDERS)[number];

export const COUNTY_DIRECTORY_UNIT_KINDS = [
  'county',
  'city',
  'town',
  'village',
  'township',
  'borough',
  'municipality',
  'school_district',
  'special_district',
] as const;
export type CountyDirectoryUnitKind = (typeof COUNTY_DIRECTORY_UNIT_KINDS)[number];

export const CountyDirectoryEditionLinkRuleSchema = z
  .strictObject({
    href_pattern: text(300)
      .refine((pattern) => compiles(pattern), 'not a regular expression')
      .nullable(),
    text_pattern: text(300)
      .refine((pattern) => compiles(pattern), 'not a regular expression')
      .nullable()
      .default(null),
    direct_url: SafeUrlSchema,
    pick: z.enum(['newest_year', 'direct']).default('newest_year'),
  })
  .superRefine((rule, ctx) => {
    if (rule.pick === 'newest_year' && rule.href_pattern === null && rule.text_pattern === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['href_pattern'],
        message: 'newest_year edition discovery needs href_pattern or text_pattern',
      });
    }
  });
export type CountyDirectoryEditionLinkRule = z.infer<typeof CountyDirectoryEditionLinkRuleSchema>;

const PartialEditionDateSchema = z
  .string()
  .regex(
    /^\d{4}(?:-(?:0[1-9]|1[0-2])(?:-(?:0[1-9]|[12]\d|3[01]))?)?$/,
    'not YYYY, YYYY-MM, or YYYY-MM-DD',
  );

export const CountyBoardDistrictConfigSchema = z.strictObject({
  expected_districts: z.int().min(1).max(100),
  term_end: PartialEditionDateSchema.nullable().default(null),
});
export type CountyBoardDistrictConfig = z.infer<typeof CountyBoardDistrictConfigSchema>;

export const COUNTY_VOTER_REPORT_KINDS = ['or_dp012a', 'ca_oimr011'] as const;
export type CountyVoterReportKind = (typeof COUNTY_VOTER_REPORT_KINDS)[number];

const MonthDaySchema = z.string().regex(/^(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])$/, 'not MM-DD');

export const CountyLocalDirectoryEntrySchema = z
  .strictObject({
    directory: RegisterIdSchema,
    state: StateCodeSchema,
    county: text(120),
    county_geoid: GeoidCountySchema,
    publisher: text(200),
    landing_url: SafeUrlSchema,
    edition_link: CountyDirectoryEditionLinkRuleSchema,
    format: z.enum(COUNTY_DIRECTORY_FORMATS),
    shape: z.enum(COUNTY_DIRECTORY_SHAPES),
    voter_report_kind: z.enum(COUNTY_VOTER_REPORT_KINDS).nullable().default(null),
    term_date_order: z.enum(COUNTY_TERM_DATE_ORDERS),
    term_end_day: z
      .partialRecord(z.enum(COUNTY_DIRECTORY_UNIT_KINDS), MonthDaySchema)
      .nullable()
      .default(null),
    skip_words: z.array(text(120)).max(200).default([]),
    expected_refresh_by: IsoDateSchema,
    turnover_hold_on: IsoDateSchema.nullable().default(null),
    edition_date: PartialEditionDateSchema.nullable().default(null),
    last_election_date: IsoDateSchema.nullable().default(null),
    effective_from: IsoDateSchema.nullable().default(null),
    expected_kinds: z.array(z.enum(COUNTY_DIRECTORY_UNIT_KINDS)).min(1).max(8),
    county_board: CountyBoardDistrictConfigSchema.nullable().default(null),
    column_split: z.boolean().default(false),
    title_after_name: z.boolean().default(false),
    name_order: z.enum(['first_last', 'last_first']).default('first_last'),
    max_bytes: z.int().min(1_000_000).max(50_000_000).nullable().default(null),
    enabled: z.boolean().optional(),
    notes: text(1000).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    const prefix = `${entry.state.toLowerCase()}-`;
    if (!entry.directory.startsWith(prefix)) {
      ctx.addIssue({
        code: 'custom',
        path: ['directory'],
        message: `directory key must start with ${prefix}`,
      });
    }
    if (entry.voter_report_kind !== null && entry.shape !== 'voter_report') {
      ctx.addIssue({
        code: 'custom',
        path: ['voter_report_kind'],
        message: 'voter_report_kind requires shape voter_report',
      });
    }
  });
export type CountyLocalDirectoryEntry = z.infer<typeof CountyLocalDirectoryEntrySchema>;

export const CountyLocalDirectoriesFileSchema = z
  .array(CountyLocalDirectoryEntrySchema)
  .max(2000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.directory)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'directory'],
          message: 'duplicate county local directory key',
        });
      }
      seen.add(row.directory);
    });
  });
export type CountyLocalDirectoriesFile = z.infer<typeof CountyLocalDirectoriesFileSchema>;

/** Loads `<dir>/county-local-directories.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadCountyLocalDirectories(
  dir: string = dataDir(),
): Promise<readonly CountyLocalDirectoryEntry[]> {
  const path = join(dir, COUNTY_LOCAL_DIRECTORIES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, CountyLocalDirectoriesFileSchema);
  return deepFreeze(rows);
}

/** Synchronous loader for `<dir>/county-local-directories.yaml`, used to build state reader tables. */
export function loadCountyLocalDirectoriesSync(
  dir: string = dataDir(),
): readonly CountyLocalDirectoryEntry[] {
  const path = join(dir, COUNTY_LOCAL_DIRECTORIES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const raw = readFileSync(path, 'utf8');
  const rows = parseYamlWith(raw, dataFileLabel(path), CountyLocalDirectoriesFileSchema);
  return deepFreeze(rows);
}

// --- data/county-directory-unit-aliases.yaml ---

export const COUNTY_DIRECTORY_UNIT_ALIASES_FILE = 'county-directory-unit-aliases.yaml';

const MUNICIPAL_ALIAS_KINDS: ReadonlySet<CountyDirectoryUnitKind> = new Set([
  'city',
  'town',
  'village',
  'township',
  'borough',
  'municipality',
]);

const ALIAS_SCHOOL_NAME_RE =
  /\b(?:school\s+district|community\s+college|board\s+of\s+education|isd|usd|esd|jusd|uhsd)\b/iu;

const ALIAS_SPECIAL_DISTRICT_NAME_RE =
  /\b(?:water\s+(?:control\s+|conservation\s+)?district|irrigation\s+district|fire\s+(?:protection\s+)?district|rural\s+fire\s+district|hospital\s+district|sanitary\s+district|cemetery\s+district|recreation\s+(?:and|&)\s+park\s+district|park\s+(?:and|&)\s+recreation\s+district|recreation\s+district|dike\s+district|diking\s+district|drainage\s+district|community\s+services\s+district|municipal\s+utility\s+district|public\s+utility\s+district|radio\s*&\s*data\s+district|harbor\s+district|port\s+of\b|library\s+district|mud\b|csd\b|fpd\b)\b/iu;

export const CountyDirectoryUnitAliasEntrySchema = z
  .strictObject({
    state: StateCodeSchema,
    county_geoid: GeoidCountySchema,
    printed_name: text(200),
    unit_kind: z.enum(COUNTY_DIRECTORY_UNIT_KINDS),
    census_unit_key: z.string().regex(/^census:\d{6}$/, 'not a census:<pid6> unit key'),
    census_name: text(200),
    notes: text(500).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    // Prevent cross-kind namesake collisions: a school or special district alias can never
    // be tagged as a municipality (city/town/village/township/borough).
    if (MUNICIPAL_ALIAS_KINDS.has(entry.unit_kind)) {
      if (ALIAS_SCHOOL_NAME_RE.test(entry.printed_name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['unit_kind'],
          message: 'school district printed_name must have unit_kind school_district',
        });
      }
      if (ALIAS_SPECIAL_DISTRICT_NAME_RE.test(entry.printed_name)) {
        ctx.addIssue({
          code: 'custom',
          path: ['unit_kind'],
          message: 'special district printed_name must have unit_kind special_district',
        });
      }
    }
  });
export type CountyDirectoryUnitAliasEntry = z.infer<typeof CountyDirectoryUnitAliasEntrySchema>;

export const CountyDirectoryUnitAliasesFileSchema = z
  .array(CountyDirectoryUnitAliasEntrySchema)
  .max(5000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      const key = `${row.state}|${row.county_geoid}|${row.unit_kind}|${row.printed_name.trim().toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'printed_name'],
          message:
            'duplicate county-scoped printed_name alias for state, county_geoid, and unit_kind',
        });
      }
      seen.add(key);
    });
  });
export type CountyDirectoryUnitAliasesFile = z.infer<typeof CountyDirectoryUnitAliasesFileSchema>;

/** Loads `<dir>/county-directory-unit-aliases.yaml`, or an empty list when absent. */
export async function loadCountyDirectoryUnitAliases(
  dir: string = dataDir(),
): Promise<readonly CountyDirectoryUnitAliasEntry[]> {
  const path = join(dir, COUNTY_DIRECTORY_UNIT_ALIASES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, CountyDirectoryUnitAliasesFileSchema);
  return deepFreeze(rows);
}

/** Synchronous loader for `<dir>/county-directory-unit-aliases.yaml`. */
export function loadCountyDirectoryUnitAliasesSync(
  dir: string = dataDir(),
): readonly CountyDirectoryUnitAliasEntry[] {
  const path = join(dir, COUNTY_DIRECTORY_UNIT_ALIASES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const raw = readFileSync(path, 'utf8');
  const rows = parseYamlWith(raw, dataFileLabel(path), CountyDirectoryUnitAliasesFileSchema);
  return deepFreeze(rows);
}

// --- data/expected-directory-losses.yaml ---

export const EXPECTED_DIRECTORY_LOSSES_FILE = 'expected-directory-losses.yaml';

export const ExpectedDirectoryLossEntrySchema = z.strictObject({
  list: z.string().min(1).max(120),
  title: text(160),
  reason: z.string().min(1).max(60),
  reviewed_on: IsoDateSchema,
  notes: text(500).nullable().default(null),
});
export type ExpectedDirectoryLossEntry = z.infer<typeof ExpectedDirectoryLossEntrySchema>;

export const ExpectedDirectoryLossesFileSchema = z
  .array(ExpectedDirectoryLossEntrySchema)
  .max(5000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      const key = `${row.list.trim().toLowerCase()}|${row.title.trim().toLowerCase()}|${row.reason.trim().toLowerCase()}`;
      if (seen.has(key)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'title'],
          message: 'duplicate expected directory loss entry for list, title, and reason',
        });
      }
      seen.add(key);
    });
  });
export type ExpectedDirectoryLossesFile = z.infer<typeof ExpectedDirectoryLossesFileSchema>;

/** Loads `<dir>/expected-directory-losses.yaml`, or an empty list when absent. */
export async function loadExpectedDirectoryLosses(
  dir: string = dataDir(),
): Promise<readonly ExpectedDirectoryLossEntry[]> {
  const path = join(dir, EXPECTED_DIRECTORY_LOSSES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, ExpectedDirectoryLossesFileSchema);
  return deepFreeze(rows);
}

/** Synchronous loader for `<dir>/expected-directory-losses.yaml`. */
export function loadExpectedDirectoryLossesSync(
  dir: string = dataDir(),
): readonly ExpectedDirectoryLossEntry[] {
  const path = join(dir, EXPECTED_DIRECTORY_LOSSES_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const raw = readFileSync(path, 'utf8');
  const rows = parseYamlWith(raw, dataFileLabel(path), ExpectedDirectoryLossesFileSchema);
  return deepFreeze(rows);
}

// --- data/vote-desk.yaml ---

export {
  VOTE_DESK_FILE,
  VOTE_DESK_PAPER_KINDS,
  VOTE_DESK_UNOPPOSED_CLASSES,
  VOTE_DESK_VERIFICATIONS,
  VoteDeskBodyCalendarSchema,
  VoteDeskCalendarEntrySchema,
  VoteDeskCalendarIdSchema,
  VoteDeskFileSchema,
  VoteDeskPaperEntrySchema,
  VoteDeskPlaceCalendarSchema,
  VoteDeskSeatShareEntrySchema,
  VoteDeskVoteDaySchema,
  duePapersOn,
  evaluateMissingPaperAlarms,
  indexVoteDesk,
  loadVoteDesk,
  loadVoteDeskSync,
  planSeatDeskEntry,
} from './data-files-vote-desk.ts';
export type {
  VoteDeskBodyCalendar,
  VoteDeskCalendarEntry,
  VoteDeskDuePaper,
  VoteDeskFile,
  VoteDeskIndex,
  VoteDeskMissingPaperAlarm,
  VoteDeskPaperEntry,
  VoteDeskPaperKind,
  VoteDeskPaperObservation,
  VoteDeskPlaceCalendar,
  VoteDeskSeatPlan,
  VoteDeskSeatShareEntry,
  VoteDeskUnopposedClass,
  VoteDeskVerification,
} from './data-files-vote-desk.ts';
// --- data/filings/season-2027.yaml ---

export const SEASON_FILINGS_FILE = join('filings', 'season-2027.yaml');

export const SeasonFilingEntrySchema = z
  .strictObject({
    id: RegisterIdSchema,
    state: StateCodeSchema,
    place: text(200),
    jurisdiction_key: SourceKeySchema.nullable().default(null),
    election_date: CalendarDateSchema.nullable(),
    general_date: CalendarDateSchema.nullable().default(null),
    election_kind: z.enum(['primary', 'general', 'special', 'runoff']),
    offices_summary: text(300),
    office_count: z.int().min(1).max(10_000).nullable().default(null),
    opens_on: CalendarDateSchema.nullable(),
    closes_on: CalendarDateSchema,
    closes_time: LocalTimeSchema.nullable().default(null),
    hourly_watch_from: CalendarDateSchema,
    hourly_watch_to: CalendarDateSchema,
    follow_up_dates: z.array(CalendarDateSchema).max(10).default([]),
    list_url: SafeUrlSchema,
    readers: z.array(RegisterIdSchema).max(10).default([]),
    watch_signal: text(300),
    verified_on: CalendarDateSchema,
    notes: text(1000).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (entry.opens_on !== null && entry.opens_on > entry.closes_on) {
      ctx.addIssue({
        code: 'custom',
        path: ['opens_on'],
        message: 'opens_on must be on or before closes_on',
      });
    }
    if (entry.election_date !== null && entry.closes_on > entry.election_date) {
      ctx.addIssue({
        code: 'custom',
        path: ['closes_on'],
        message: 'closes_on must be on or before election_date',
      });
    }
    if (
      entry.election_date !== null &&
      entry.general_date !== null &&
      entry.election_date > entry.general_date
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['general_date'],
        message: 'general_date must be on or after election_date',
      });
    }
    if (entry.hourly_watch_from > entry.hourly_watch_to) {
      ctx.addIssue({
        code: 'custom',
        path: ['hourly_watch_from'],
        message: 'hourly_watch_from must be on or before hourly_watch_to',
      });
    }
  });
export type SeasonFilingEntry = z.infer<typeof SeasonFilingEntrySchema>;

export const SeasonFilingsFileSchema = z
  .array(SeasonFilingEntrySchema)
  .max(2000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: 'duplicate season filing id',
        });
      }
      seen.add(row.id);
    });
  });
export type SeasonFilingsFile = z.infer<typeof SeasonFilingsFileSchema>;

/** Loads `<dir>/filings/season-2027.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadSeasonFilings(
  dir: string = dataDir(),
): Promise<readonly SeasonFilingEntry[]> {
  const path = join(dir, SEASON_FILINGS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, SeasonFilingsFileSchema);
  return deepFreeze(rows);
}

// --- data/filings/special-watch-list.yaml ---

export const SPECIAL_WATCH_LIST_FILE = join('filings', 'special-watch-list.yaml');

export const SpecialWatchEntrySchema = z
  .strictObject({
    id: RegisterIdSchema,
    state: StateCodeSchema,
    seat: text(120),
    office_type_id: RefIdSchema,
    district_key: SourceKeySchema.nullable().default(null),
    seat_label: text(120).nullable().default(null),
    reason: text(300),
    contingent: z.boolean(),
    contingent_on: text(200).nullable().default(null),
    order_source_url: SafeUrlSchema,
    order_source_access: z.enum(['reachable', 'blocked']),
    watch_from: CalendarDateSchema,
    watch_to: CalendarDateSchema,
    status: z.enum(['awaiting_order', 'called']),
    verified_on: CalendarDateSchema,
    notes: text(1000).nullable().default(null),
  })
  .superRefine((entry, ctx) => {
    if (entry.watch_from > entry.watch_to) {
      ctx.addIssue({
        code: 'custom',
        path: ['watch_from'],
        message: 'watch_from must be on or before watch_to',
      });
    }
    if (entry.contingent && entry.contingent_on === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['contingent_on'],
        message: 'contingent watch entry must specify contingent_on',
      });
    }
    if (!entry.contingent && entry.contingent_on !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['contingent_on'],
        message: 'non-contingent watch entry must have contingent_on null',
      });
    }
  });
export type SpecialWatchEntry = z.infer<typeof SpecialWatchEntrySchema>;

export const SpecialWatchListFileSchema = z
  .array(SpecialWatchEntrySchema)
  .max(2000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.id)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'id'],
          message: 'duplicate special watch id',
        });
      }
      seen.add(row.id);
    });
  });
export type SpecialWatchListFile = z.infer<typeof SpecialWatchListFileSchema>;

/** Loads `<dir>/filings/special-watch-list.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadSpecialWatchList(
  dir: string = dataDir(),
): Promise<readonly SpecialWatchEntry[]> {
  const path = join(dir, SPECIAL_WATCH_LIST_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, SpecialWatchListFileSchema);
  return deepFreeze(rows);
}

/** Loads `<dir>/ia-appointed-townships.yaml`, or null when absent; throws DataFileError on invalid entries. */
export async function loadIowaAppointedTownships(
  dir: string = dataDir(),
): Promise<IowaAppointedTownshipsFile | null> {
  const path = join(dir, IA_APPOINTED_TOWNSHIPS_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const file = await readYamlFile(path, IowaAppointedTownshipsFileSchema);
  return deepFreeze(file);
}

/** Loads `<dir>/municipal-partisan.yaml`, or null when absent; throws DataFileError on invalid entries. */
export async function loadMunicipalPartisan(
  dir: string = dataDir(),
): Promise<MunicipalPartisanFile | null> {
  const path = join(dir, MUNICIPAL_PARTISAN_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const file = await readYamlFile(path, MunicipalPartisanFileSchema);
  return deepFreeze(file);
}

export const NON_CENSUS_UNITS_FILE = 'non-census-units.yaml';

export const NON_CENSUS_UNIT_KINDS = ['coop', 'special_district'] as const;
export type NonCensusUnitKind = (typeof NON_CENSUS_UNIT_KINDS)[number];

/**
 * A source's own stable namespaced ID (for example `bia-tribe:252`, `ut-school:1234`,
 * `coop-ein:123456789`). Never a bare body name, because names repeat across counties.
 */
export const NonCensusUnitKeySchema = z
  .string()
  .max(200)
  .regex(
    /^[a-z][a-z0-9-]{1,39}:[A-Za-z0-9._:-]+$/,
    'must be a namespaced stable source ID (<prefix>:<id>) with no spaces',
  );

export const NonCensusUnitEntrySchema = z
  .strictObject({
    key: NonCensusUnitKeySchema,
    name: text(200),
    kind: z.enum(NON_CENSUS_UNIT_KINDS),
    state: StateCodeSchema,
    parent: SourceKeySchema,
    source_url: SafeUrlSchema,
    class: RefIdSchema.max(60).optional(),
    verified_on: IsoDateSchema.optional(),
    notes: text(1000).optional(),
  })
  .refine((row) => row.parent !== row.key, {
    message: 'parent must differ from key',
    path: ['parent'],
  });
export type NonCensusUnitEntry = z.infer<typeof NonCensusUnitEntrySchema>;

export const NonCensusUnitsFileSchema = z
  .array(NonCensusUnitEntrySchema)
  .max(20_000)
  .superRefine((rows, ctx) => {
    const seen = new Set<string>();
    rows.forEach((row, i) => {
      if (seen.has(row.key)) {
        ctx.addIssue({
          code: 'custom',
          path: [i, 'key'],
          message: 'duplicate non-census unit key',
        });
      }
      seen.add(row.key);
    });
  });
export type NonCensusUnitsFile = z.infer<typeof NonCensusUnitsFileSchema>;

/** Loads `<dir>/non-census-units.yaml`, or an empty list when absent; throws DataFileError on invalid entries. */
export async function loadNonCensusUnits(
  dir: string = dataDir(),
): Promise<readonly NonCensusUnitEntry[]> {
  const path = join(dir, NON_CENSUS_UNITS_FILE);
  if (!existsSync(path)) {
    return Object.freeze([]);
  }
  const rows = await readYamlFile(path, NonCensusUnitsFileSchema);
  return deepFreeze(rows);
}

/** Loads `<dir>/il-vacant-township-assessors.yaml`, or null when absent; throws DataFileError on invalid entries. */
export async function loadIlVacantTownshipAssessors(
  dir: string = dataDir(),
): Promise<IllinoisVacantTownshipAssessorsFile | null> {
  const path = join(dir, IL_VACANT_TOWNSHIP_ASSESSORS_FILE);
  if (!existsSync(path)) {
    return null;
  }
  const file = await readYamlFile(path, IllinoisVacantTownshipAssessorsFileSchema);
  return deepFreeze(file);
}
// --- the start of every command ---

/** Every data file a pipeline command may read, with its loader; validated at the start of every command. */
export const DATA_FILE_LOADERS: Readonly<Record<string, (dir: string) => Promise<unknown>>> =
  Object.freeze({
    sources: loadSources,
    photoTerms: loadPhotoTerms,
    statewideWikidata: loadStatewideWikidata,
    governorTerms: loadGovernorTerms,
    boundarySources: loadBoundarySources,
    registries: loadRegistries,
    coopEinOverrides: loadCoopEinOverrides,
    countyNameOverrides: loadCountyNameOverrides,
    unitOverrides: loadUnitOverrides,
    nicknameSupplement: loadNicknameSupplement,
    snapshotSources: loadSnapshotSources,
    timezones: loadTimezones,
    parties: loadParties,
    waveDates: loadWaveDates,
    training: loadTraining,
    financeCalendars: loadFinanceCalendars,
    powers: loadPowers,
    issues: loadIssues,
    powerPhrases: loadPowerPhrases,
    searchSynonyms: loadSearchSynonyms,
    medslOfficeMap: loadMedslOfficeMap,
    motionRules: loadMotionRules,
    rubric: loadRubricFiles,
    screenKeywords: loadScreenKeywords,
    fecMappingSource: loadFecMappingSource,
    // The funding files of DATA-funding-* under data/funding/ (states/<ST>/donors.yaml included).
    funding: validateFundingDir,
    // DATA-funding-state-donors' `category` against DATA-funding-donor-categories (D-946).
    stateDonorCategories: checkStateDonorCategories,
    // PIPE-owner-saves: the files the owner saves by hand.
    ownerSaves: loadOwnerSaves,
    // DATA-records-*: the body registry, overrides, corrections, audits, fairness, own-words
    // sources, aliases, local salience, Legistar clients and earlier offices, then the cross-file
    // rules (the three records loaders above cover their own files).
    records: validateRecordsDir,
    // DATA-records-executive-action-issues: the rules that tie a kind of executive act to an issue.
    executiveActionIssues: loadExecutiveActionIssues,
    bundleWithholds: loadBundleWithholds,
    countyCombinedOffices: loadCountyCombinedOffices,
    specialElections: loadSpecialElections,
    wholeUnitDistricts: loadWholeUnitDistricts,
    winnerHolds: loadWinnerHolds,
    verifiedHolderChanges: loadVerifiedHolderChanges,
    unopposedRules: loadUnopposedRules,
    termLimits: validateTermLimitsDir,
    precinctMaps: loadPrecinctMaps,
    countyLocalDirectories: loadCountyLocalDirectories,
    countyDirectoryUnitAliases: loadCountyDirectoryUnitAliases,
    expectedDirectoryLosses: loadExpectedDirectoryLosses,

    voteDesk: loadVoteDesk,
    seasonFilings: loadSeasonFilings,
    specialWatchList: loadSpecialWatchList,
    iaAppointedTownships: loadIowaAppointedTownships,
    municipalPartisan: loadMunicipalPartisan,
    ilVacantTownshipAssessors: loadIlVacantTownshipAssessors,
    ipedsCollegeBoards: validateIpedsCollegeBoardsFile,
    txWaterDistrictAliases: loadTxWaterDistrictAliases,
    addedUnits: loadAddedUnits,
    nonCensusUnits: loadNonCensusUnits,
    partisanByLaw: loadPartisanByLaw,
    turnoverWindows: loadTurnoverWindows,
    specialDistrictLaws: loadSpecialDistrictLaws,
  });

export {
  SPECIAL_DISTRICT_LAWS_FILE,
  SpecialDistrictLawEntrySchema,
  SpecialDistrictLawsFileSchema,
  loadSpecialDistrictLaws,
  loadSpecialDistrictLawsSync,
  lookupSpecialDistrictLaw,
};
export type { SpecialDistrictLawEntry, SpecialDistrictLawsFile };

export {
  TURNOVER_WINDOWS_FILE,
  TurnoverWindowSchema,
  TurnoverWindowsFileSchema,
  loadTurnoverWindows,
  loadTurnoverWindowsSync,
};
export type { TurnoverWindow, TurnoverWindowsFile };

export {
  ADDED_UNITS_FILE,
  ADDED_UNIT_STATES,
  ADDED_UNIT_STATUS_BASES,
  AddedUnitEntrySchema,
  AddedUnitsFileSchema,
  COUNTY_COMBINED_OFFICES_FILE,
  CountyCombinedOfficeRowSchema,
  MAX_SINGLE_LOAD_REMOVAL_SHARE,
  MUNICIPAL_PARTISAN_FILE,
  MunicipalPartisanEntrySchema,
  MunicipalPartisanFileSchema,
  PARTISAN_BY_LAW_FILE,
  PartisanByLawFileSchema,
  TX_WATER_ALIAS_KINDS,
  TX_WATER_DISTRICT_ALIASES_FILE,
  TxWaterDistrictAliasSchema,
  TxWaterDistrictAliasesFileSchema,
  buildCountyCombinedOfficeIndex,
  buildMunicipalPartisanIndex,
  checkAddedUnitsAgainstTxAliases,
  checkPowerQuoteQuality,
  checkStateRemovalShare,
  isDefinitionOnlyQuote,
  isExecutiveVetoOnlyQuote,
  isWrongCityClassCitation,
  loadAddedUnits,
  loadAddedUnitsSync,
  loadCountyCombinedOffices,
  loadCountyCombinedOfficesSync,
  loadPartisanByLaw,
  loadPartisanByLawSync,
  loadTxWaterDistrictAliases,
  loadTxWaterDistrictAliasesSync,
  parseCountyCombinedOfficesCsv,
};
export type {
  AddedUnitEntry,
  AddedUnitState,
  AddedUnitStatusBasis,
  AddedUnitsFile,
  CheckedOfficePowers,
  CheckedPowerEntry,
  CountyCombinedOfficeFamily,
  CountyCombinedOfficeIndex,
  CountyCombinedOfficeRow,
  MunicipalPartisanEntry,
  MunicipalPartisanFile,
  PartisanByLawFile,
  PowerQuoteIssue,
  PowerQuoteIssueKind,
  TxWaterAliasKind,
  TxWaterDistrictAlias,
  TxWaterDistrictAliasesFile,
};

/** Loads every file of DATA_FILE_LOADERS; throws one DataFileError holding the problems of all of them. */
export async function validateDataFiles(dir: string = dataDir()): Promise<void> {
  const problems: string[] = [];
  for (const loadFile of Object.values(DATA_FILE_LOADERS)) {
    try {
      await loadFile(dir);
    } catch (error) {
      if (!(error instanceof DataFileError)) {
        throw error;
      }
      problems.push(...error.problems);
    }
  }
  if (problems.length > 0) {
    throw new DataFileError(problems);
  }
}
