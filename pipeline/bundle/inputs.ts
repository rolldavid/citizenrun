// Step 1 of the bundle writer: the newest complete output of every stage and state it merges.
import {
  BCampaignLinkSchema,
  BCommitteeMembershipSchema,
  BContactPointSchema,
  BDistrictFallbackSchema,
  BDistrictRegistrationSchema,
  BDistrictSchema,
  BElectionSchema,
  BElectorContestSchema,
  BFilingTrackSchema,
  BFinanceReportDeadlineSchema,
  BFormSchema,
  BGeometrySchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BLegislativeCommitteeSchema,
  BOfficePayYearSchema,
  BOfficePowerSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonAliasSchema,
  BPersonSchema,
  BResultSchema,
  BZipCentroidSchema,
  Hex64Schema,
  IsoDateSchema,
  PartySchema,
} from '@citizenrun/shared';
import type {
  BCampaignLink,
  BCommitteeMembership,
  BContactPoint,
  BDistrict,
  BDistrictFallback,
  BDistrictRegistration,
  BElection,
  BElectorContest,
  BFilingTrack,
  BFinanceReportDeadline,
  BForm,
  BGeometry,
  BGivenNameAlias,
  BJurisdiction,
  BLegislativeCommittee,
  BOffice,
  BOfficePayYear,
  BOfficePower,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BResult,
  BZipCentroid,
} from '@citizenrun/shared';
import { z } from 'zod';
import { ledgerMonth, readStopped } from '../extract/ledger.ts';
import { NoticeRowSchema, S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import type { NoticeRow } from '../extract/stage6-files.ts';
import { DIRECTORY_FUNNEL_FILE, DirectoryFunnelRowSchema } from './directory-funnel.ts';
import type { DirectoryFunnelRow } from './directory-funnel.ts';
import { bucketKeys } from '../lib/bucket.ts';
import {
  loadBoundarySources,
  loadParties,
  loadPowerPhrases,
  loadPowers,
  loadSearchSynonyms,
} from '../lib/data-files.ts';
import type {
  BoundarySource,
  PartiesFile,
  PowerPhrasesRow,
  SearchSynonymRow,
} from '../lib/data-files.ts';
import { FactSchema } from '../lib/facts.ts';
import type { Fact } from '../lib/facts.ts';
import { HostRegistry, readQueue } from '../lib/fetch/hosts.ts';
import type { PrintedPartyLabel } from '../lib/party.ts';
import { readInBatches } from './batches.ts';
import { readStageMeta, verifiedStageMeta } from '../lib/runner.ts';
import type { RunContext, StageId, StageMeta } from '../lib/runner.ts';
import { appendAll } from '../lib/arrays.ts';
import { RECORDS_STAGE } from '../records/bundle-rows.ts';
import { LISTING_DATASET, PARSED_LISTING_FILE, readParsedListing } from '../sources/census-gus.ts';
import { CAMPAIGN_LINKS_FILE } from '../campaign/stage.ts';
import { CONTACT_POINTS_FILE, CONTACT_POINTS_STAGE } from '../contacts/filter.ts';
import { S05_FINANCE_FILES } from '../stages/s05-finance-reports.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from '../stages/shared/office-ref.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import { StageFileInvalid, loadStageRows, newestFailure } from '../stages/shared/stage-io.ts';
import {
  DerivedFactSchema,
  ResultStartRowSchema,
  S10_DERIVE_FILES,
  SeatStateRowSchema,
  SupersededSourcedRowSchema,
  TurnoverEvidenceRowSchema,
} from '../stages/derive/output.ts';
import type {
  DerivedFact,
  ResultStartRow,
  SeatStateRow,
  SupersededSourcedRow,
  TurnoverEvidenceRow,
} from '../stages/derive/output.ts';
import { QuoteRowSchema, S03_FILES, TemplateOutputSchema } from '../templates/output.ts';
import type { QuoteRow, TemplateOutput } from '../templates/output.ts';
import type { StateFilings } from './filings-inputs.ts';
import type { PersonMergeCandidate } from './person-merges.ts';
import type {
  PowerIssues,
  RecordActivityLabel,
  RecordActivityRecords,
  RecordActivityRollCall,
  RecordBodyRef,
} from './record-activity.ts';

/** One row of a stage's `coverage` file: stage 1's counters. */
export const CoverageRowSchema = z.strictObject({
  name: z.string().min(1).max(200),
  value: z.int().min(0),
});
export type CoverageRow = z.infer<typeof CoverageRowSchema>;

/** One row of stage 9's `assets` file: a stored photo a person of the output uses. */
export const AssetRowSchema = z.strictObject({
  path: z.string().regex(/^assets\/photos\/[0-9a-f]{64}\.jpg$/),
  sha256: Hex64Schema,
  bytes: z.int().min(1).max(20_000_000),
  width: z.int().min(1),
  height: z.int().min(1),
  content_type: z.literal('image/jpeg'),
});
export type AssetRow = z.infer<typeof AssetRowSchema>;

/** Stage 9's stage-internal file of the party labels its sources printed (PIPE-people-photos, D-944). */
export const PARTY_LABELS_FILE = 'party_labels';

/** One row of stage 9's `party_labels` file: a printed label, the key it normalises to, where it was read and its rank. */
export const PartyLabelRowSchema = z.strictObject({
  key: PartySchema,
  label: z.string().min(1).max(500),
  source_url: z.string().min(1).max(2048).nullable(),
  rank: z.int().min(0).max(100),
});

export type StageFailure = NonNullable<Awaited<ReturnType<typeof newestFailure>>>;

/** Structured diagnostic recorded when a stage file fails JSON/schema/hash validation on read. */
export type StageFileHeld = {
  readonly state: string;
  readonly stage: StageId;
  readonly file: string;
  readonly lineNumber: number | null;
  readonly message: string;
  readonly kind: 'core' | 'additive';
};

export type StateInputs = {
  readonly state: string;
  /** The state's FIPS code, from stage 1's `tiger:state:<fips>` district; null when it has none. */
  readonly fips: string | null;
  readonly base: {
    readonly meta: StageMeta;
    readonly failure: StageFailure | null;
    readonly jurisdictions: readonly BJurisdiction[];
    readonly districts: readonly BDistrict[];
    readonly district_fallbacks: readonly BDistrictFallback[];
    readonly geometry: readonly BGeometry[];
    readonly coverage: readonly CoverageRow[];
  };
  readonly known: {
    readonly meta: StageMeta | null;
    readonly offices: readonly BOffice[];
    readonly office_powers: readonly BOfficePower[];
    readonly people: readonly BPerson[];
    readonly officeholders: readonly BOfficeholder[];
    readonly office_refs: readonly OfficeRefRow[];
    readonly elections: readonly BElection[];
    /** The floterial districts and their geometry rows; absent or empty without any. */
    readonly districts?: readonly BDistrict[];
    readonly geometry?: readonly BGeometry[];
  };
  readonly coops: {
    readonly meta: StageMeta | null;
    readonly jurisdictions: readonly BJurisdiction[];
    readonly districts: readonly BDistrict[];
    readonly district_fallbacks: readonly BDistrictFallback[];
    readonly geometry: readonly BGeometry[];
    readonly offices: readonly BOffice[];
    readonly office_powers: readonly BOfficePower[];
    readonly people: readonly BPerson[];
    readonly officeholders: readonly BOfficeholder[];
    readonly office_refs: readonly OfficeRefRow[];
    readonly facts: readonly Fact[];
  };
  readonly templates: {
    readonly meta: StageMeta | null;
    readonly failure: StageFailure | null;
    readonly output: TemplateOutput | null;
    readonly quotes: readonly QuoteRow[];
  };
  readonly expand: {
    readonly meta: StageMeta | null;
    readonly offices: readonly BOffice[];
    readonly office_powers: readonly BOfficePower[];
    /** Absent before the history writer or without a complete register input. */
    readonly office_pay_years?: readonly BOfficePayYear[];
    readonly elections: readonly BElection[];
    readonly jurisdictions: readonly BJurisdiction[];
    readonly districts: readonly BDistrict[];
    readonly district_fallbacks: readonly BDistrictFallback[];
    readonly geometry: readonly BGeometry[];
    readonly office_refs: readonly OfficeRefRow[];
  };
  readonly deadlines: {
    readonly meta: StageMeta | null;
    readonly filing_tracks: readonly BFilingTrack[];
    readonly facts: readonly Fact[];
  };
  readonly people: {
    readonly meta: StageMeta | null;
    readonly people: readonly BPerson[];
    readonly person_aliases: readonly BPersonAlias[];
    readonly officeholders: readonly BOfficeholder[];
    readonly legislative_committees?: readonly BLegislativeCommittee[];
    readonly committee_memberships?: readonly BCommitteeMembership[];
    readonly assets: readonly AssetRow[];
    /** The party labels the people's sources printed; absent or empty without the file. */
    readonly party_labels?: readonly PrintedPartyLabel[];
  };
  /** Stage 9b's local holders (PIPE-local-bodies); absent or empty without an output. */
  readonly local?: {
    readonly meta: StageMeta | null;
    readonly people: readonly BPerson[];
    readonly person_aliases: readonly BPersonAlias[];
    readonly officeholders: readonly BOfficeholder[];
    readonly facts: readonly Fact[];
    readonly assets: readonly AssetRow[];
    readonly directory_funnel?: readonly DirectoryFunnelRow[];
  };
  /** PIPE-derived's derived holders, their people and its facts; absent or empty without an output. */
  readonly derive?: {
    readonly meta: StageMeta | null;
    readonly people: readonly BPerson[];
    readonly person_aliases: readonly BPersonAlias[];
    readonly officeholders: readonly BOfficeholder[];
    readonly result_starts?: readonly ResultStartRow[];
    readonly facts: readonly DerivedFact[];
    readonly superseded_sourced?: readonly SupersededSourcedRow[];
    readonly seat_states?: readonly SeatStateRow[];
    readonly turnover_evidence?: readonly TurnoverEvidenceRow[];
  };
  /** Hosts marked `blocked_from_ci` whose queue names the state, and challenged quote hosts. */
  readonly blockedHosts: readonly string[];
  /** Stage 6's office facts from the newest complete `s06-extract` output; none without one. */
  readonly extractFacts?: readonly Fact[];
  /** Stage 6's scraped deadline notices (PIPE-deadline-notices); none without an output. */
  readonly notices?: readonly NoticeRow[];
  /** The `extraction` check of that output; null without one (the coverage then reports zeros). */
  readonly extraction?: ExtractionCounts | null;
  /** Stage 7's results from the newest complete `s07-results` output; none without one. */
  readonly results?: { readonly meta: StageMeta | null; readonly results: readonly BResult[] };
  /** Stage 7's cash facts on officeholders from the newest complete `s07-money` output. */
  readonly money?: { readonly meta: StageMeta | null; readonly facts: readonly Fact[] };
  /** Stage 11's lean facts on districts from the newest complete `s11-lean` output. */
  readonly lean?: { readonly meta: StageMeta | null; readonly facts: readonly Fact[] };
  /**
   * Stage 7's registered voters from the newest complete `s07-registration` output, with its
   * counters (PIPE-registration), and its facts: party committee offices' `electorate` from
   * the state's registration by party; none without one.
   */
  readonly registration?: {
    readonly meta: StageMeta | null;
    readonly district_registrations: readonly BDistrictRegistration[];
    readonly coverage: readonly CoverageRow[];
    readonly facts?: readonly Fact[];
  };
  /** Stage 12's forms from the newest complete `s12-forms` output; none without one. */
  readonly forms?: { readonly meta: StageMeta | null; readonly forms: readonly BForm[] };
  /** The finance-reports stage's report deadlines (B-finance_report_deadlines); none without an output. */
  readonly financeReports?: {
    readonly meta: StageMeta | null;
    readonly finance_report_deadlines: readonly BFinanceReportDeadline[];
  };
  /** The campaign-links stage's links (B-campaign_links); none without an output. */
  readonly campaignLinks?: {
    readonly meta: StageMeta | null;
    readonly campaign_links: readonly BCampaignLink[];
  };
  /** Official contact points collected for the state; none without an output. */
  readonly contactPoints?: {
    readonly meta: StageMeta | null;
    readonly contact_points: readonly BContactPoint[];
  };
  /** Stage 8's carried filing sources and their facts; read only by a writer whose revision carries filings. */
  readonly filings?: StateFilings;
};

/** The share extracted (PIPE-coverage-stats `ai`), from the `extraction` check of `s06-extract`. */
export type ExtractionCounts = { readonly unitsExtracted: number; readonly unitsQueued: number };

/**
 * The nation (D-943) in the shape of a state's inputs, under `US`: stage 1's nation rows, stage
 * 2's President and Vice President, stage 9's people of `US` when it has some, and the elector
 * contests of stage 2 with stage 7's elector results (`elector_results`, keyed by contest).
 */
export type NationInputs = StateInputs & {
  readonly electorContests: readonly BElectorContest[];
  readonly electorResults: {
    readonly meta: StageMeta | null;
    readonly rows: readonly BElectorContest[];
  };
};

export type BundleInputs = {
  /** The states with a complete stage 1 output, sorted. */
  readonly states: readonly StateInputs[];
  /** States with a stage 1 failure record and no complete output, sorted, with that failure. */
  readonly missing: readonly { readonly state: string; readonly failure: StageFailure }[];
  readonly zipCentroids: readonly BZipCentroid[];
  readonly zipMeta: StageMeta | null;
  readonly givenNameAliases: readonly BGivenNameAlias[];
  readonly givenNameMeta: StageMeta | null;
  /** Listing rows with a non-empty web address, by state FIPS, from the edition stage 1 used. */
  readonly listingWebsites: ReadonlyMap<string, number>;
  readonly boundarySources: readonly BoundarySource[];
  /** The month's `pipeline-stopped.json` exists: the AI budget is exhausted (coverage `ai`). */
  readonly aiStopped?: boolean;
  /** data/power-phrases.yaml and data/search-synonyms.yaml, the national lists of revision 1. */
  readonly powerPhrases?: readonly PowerPhrasesRow[];
  readonly searchSynonyms?: readonly SearchSynonymRow[];
  /** data/parties.yaml: the official party names and the aliases (B-parties, D-944). */
  readonly parties?: PartiesFile;
  /** The nation; null or absent when stage 1's `US` output holds no nation row. */
  readonly nation?: NationInputs | null;
  /** data/powers.yaml's issues of each power, which the body-level record count reads. */
  readonly powers?: readonly PowerIssues[];
  /** What the body-level record count reads of the records outputs (D-948); null or absent without any. */
  readonly records?: RecordActivityRecords | null;
  /** Optional candidate person merge pairs evaluated by the bundle writer's proof gate. */
  readonly personMerges?: readonly PersonMergeCandidate[];
  /** Structured diagnostics for stage files held back due to invalid lines or metadata mismatches. */
  readonly heldStageFiles?: readonly StageFileHeld[];
};

const EXTRACTION_CHECK = 'extraction';
const UNITS_EXTRACTED = /(?:^|\s)units_extracted=(\d+)(?:\s|$)/;
const UNITS_QUEUED = /(?:^|\s)units_queued=(\d+)(?:\s|$)/;

/** `units_extracted` and `units_queued` of an `s06-extract` output's `extraction` check, or null. */
export function extractionCounts(meta: StageMeta | null): ExtractionCounts | null {
  const detail = meta?.checks.find((check) => check.name === EXTRACTION_CHECK)?.detail;
  if (detail === undefined) return null;
  const extracted = UNITS_EXTRACTED.exec(detail)?.[1];
  const queued = UNITS_QUEUED.exec(detail)?.[1];
  if (extracted === undefined || queued === undefined) return null;
  return { unitsExtracted: Number(extracted), unitsQueued: Number(queued) };
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

/** A reader of one stage's complete output for one state; every file reads as [] without one. */
async function stageReader(ctx: RunContext, stage: StageId, state: string) {
  const meta = await verifiedStageMeta(ctx.bucket, stage, state);
  return stageSnapshot(ctx, stage, state, meta);
}

function stageSnapshot(ctx: RunContext, stage: StageId, state: string, meta: StageMeta | null) {
  const rows = async <T>(name: string, schema: z.ZodType<T>): Promise<readonly T[]> =>
    meta === null ? [] : ((await loadStageRows(ctx, stage, state, name, schema, meta)) ?? []);
  return { meta, rows };
}

const STATE_FILE = /^([A-Z]{2})\/(?:_meta\.json|_failed-[A-Za-z0-9-]{1,64}\.json)$/;

/** The states (never `US`) with a stage 1 `_meta.json` or failure record, sorted. */
export async function baseStates(ctx: RunContext): Promise<readonly string[]> {
  const sample = bucketKeys.stageMeta('s01-base', 'US');
  const prefix = sample.slice(0, sample.length - 'US/_meta.json'.length);
  const found = new Set<string>();
  for await (const info of ctx.bucket.list(prefix)) {
    const state = STATE_FILE.exec(info.key.slice(prefix.length))?.[1];
    if (state !== undefined && state !== 'US') {
      found.add(state);
    }
  }
  return [...found].sort(byteOrder);
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export async function readBlockedHostsByState(
  ctx: RunContext,
): Promise<ReadonlyMap<string, Set<string>>> {
  const registry = new HostRegistry(ctx.bucket);
  await registry.load();
  const out = new Map<string, Set<string>>();
  const queues = await readInBatches(
    registry.blockedHosts(),
    async (host) => {
      const queue = await readQueue(ctx.bucket, host);
      return { host, states: new Set(queue.map((entry) => entry.state)) };
    },
    'queue',
  );
  for (const { host, states } of queues) {
    for (const state of states) {
      if (state === null) {
        continue;
      }
      const set = out.get(state) ?? new Set<string>();
      set.add(host);
      out.set(state, set);
    }
  }
  return out;
}

async function listingWebsites(
  ctx: RunContext,
  editions: ReadonlySet<string>,
): Promise<ReadonlyMap<string, number>> {
  const counts = new Map<string, number>();
  for (const edition of [...editions].sort(byteOrder)) {
    const key = bucketKeys.dataset(LISTING_DATASET, edition, PARSED_LISTING_FILE);
    if ((await ctx.bucket.head(key)) === null) {
      continue;
    }
    for await (const row of readParsedListing(ctx, edition)) {
      if (row.web_address !== null && row.web_address.trim() !== '') {
        counts.set(row.fips_state, (counts.get(row.fips_state) ?? 0) + 1);
      }
    }
  }
  return counts;
}

async function readOptionalDirectoryFunnel(
  ctx: RunContext,
  local: Awaited<ReturnType<typeof stageReader>>,
  state: string,
): Promise<readonly DirectoryFunnelRow[]> {
  try {
    return await local.rows(DIRECTORY_FUNNEL_FILE, DirectoryFunnelRowSchema);
  } catch (error) {
    if (!(error instanceof StageFileInvalid)) throw error;
    ctx.log.warn('bundle.directory_funnel_unreadable', {
      state,
      file: DIRECTORY_FUNNEL_FILE,
      lineNumber: error.lineNumber,
    });
    return [];
  }
}

async function readState(
  ctx: RunContext,
  state: string,
  baseMeta: StageMeta,
  baseFailure: StageFailure | null,
  blocked: ReadonlySet<string>,
): Promise<{ readonly input: StateInputs | null; readonly held: readonly StageFileHeld[] }> {
  const held: StageFileHeld[] = [];
  const recordHeld = (error: StageFileInvalid, kind: 'core' | 'additive'): void => {
    const entry: StageFileHeld = {
      state,
      stage: error.stage,
      file: error.file,
      lineNumber: error.lineNumber,
      message: error.message,
      kind,
    };
    held.push(entry);
    ctx.log.warn('bundle.stage_file_held', entry);
  };
  const readAdditive = async <T>(reader: () => Promise<T>, fallbackValue: T): Promise<T> => {
    try {
      return await reader();
    } catch (error) {
      if (!(error instanceof StageFileInvalid)) throw error;
      recordHeld(error, 'additive');
      return fallbackValue;
    }
  };

  let core: {
    readonly fips: string | null;
    readonly base: StateInputs['base'];
    readonly known: StateInputs['known'];
    readonly coops: StateInputs['coops'];
    readonly templates: StateInputs['templates'];
    readonly expand: StateInputs['expand'];
    readonly deadlines: StateInputs['deadlines'];
    readonly people: StateInputs['people'];
    readonly local: NonNullable<StateInputs['local']>;
    readonly derive: NonNullable<StateInputs['derive']>;
    readonly extractFacts: readonly Fact[];
    readonly notices: readonly NoticeRow[];
    readonly extraction: ExtractionCounts | null;
    readonly blockedHosts: readonly string[];
  };

  try {
    const base = stageSnapshot(ctx, 's01-base', state, baseMeta);
    const known = await stageReader(ctx, 's02-known', state);
    const coops = await stageReader(ctx, 's02-coops', state);
    const templates = await stageReader(ctx, 's03-templates', state);
    const expand = await stageReader(ctx, 's04-expand', state);
    const deadlines = await stageReader(ctx, 's05-deadlines', state);
    const people = await stageReader(ctx, 's09-people', state);
    const local = await stageReader(ctx, 's09-local', state);
    const derive = await stageReader(ctx, 's10-derive', state);
    const extract = await stageReader(ctx, 's06-extract', state);
    const districts = await base.rows('districts', BDistrictSchema);
    const stateDistrict = districts.find((row) => row.source_key.startsWith('tiger:state:'));
    const quotes = await templates.rows(S03_FILES.quotes, QuoteRowSchema);
    // Keep a missing history distinct from a complete empty file, including during a stage rewrite.
    const history = expand.meta?.files.find((file) => file.name === 'office_pay_years');
    const payYears =
      history === undefined ? null : await expand.rows(history.name, BOfficePayYearSchema);
    const hosts = new Set(blocked);
    for (const quote of quotes) {
      const host = quote.reason === 'challenge' ? hostOf(quote.source_url) : null;
      if (host !== null) {
        hosts.add(host);
      }
    }
    core = {
      fips:
        stateDistrict === undefined ? null : stateDistrict.source_key.slice('tiger:state:'.length),
      base: {
        meta: baseMeta,
        failure: baseFailure,
        jurisdictions: await base.rows('jurisdictions', BJurisdictionSchema),
        districts,
        district_fallbacks: await base.rows('district_fallbacks', BDistrictFallbackSchema),
        geometry: await base.rows('geometry', BGeometrySchema),
        coverage: await base.rows('coverage', CoverageRowSchema),
      },
      known: {
        meta: known.meta,
        offices: await known.rows('offices', BOfficeSchema),
        office_powers: await known.rows('office_powers', BOfficePowerSchema),
        people: await known.rows('people', BPersonSchema),
        officeholders: await known.rows('officeholders', BOfficeholderSchema),
        office_refs: await known.rows(OFFICE_REFS_FILE, OfficeRefRowSchema),
        elections: await known.rows('elections', BElectionSchema),
        districts: await known.rows('districts', BDistrictSchema),
        geometry: await known.rows('geometry', BGeometrySchema),
      },
      coops: {
        meta: coops.meta,
        jurisdictions: await coops.rows('jurisdictions', BJurisdictionSchema),
        districts: await coops.rows('districts', BDistrictSchema),
        district_fallbacks: await coops.rows('district_fallbacks', BDistrictFallbackSchema),
        geometry: await coops.rows('geometry', BGeometrySchema),
        offices: await coops.rows('offices', BOfficeSchema),
        office_powers: await coops.rows('office_powers', BOfficePowerSchema),
        people: await coops.rows('people', BPersonSchema),
        officeholders: await coops.rows('officeholders', BOfficeholderSchema),
        office_refs: await coops.rows(OFFICE_REFS_FILE, OfficeRefRowSchema),
        facts: await coops.rows('facts', FactSchema),
      },
      templates: {
        meta: templates.meta,
        failure: await newestFailure(ctx, 's03-templates', state),
        output: (await templates.rows(S03_FILES.template, TemplateOutputSchema))[0] ?? null,
        quotes,
      },
      expand: {
        meta: expand.meta,
        offices: await expand.rows('offices', BOfficeSchema),
        office_powers: await expand.rows('office_powers', BOfficePowerSchema),
        ...(payYears !== null && payYears.length === history?.rows
          ? { office_pay_years: payYears }
          : {}),
        elections: await expand.rows('elections', BElectionSchema),
        jurisdictions: await expand.rows('jurisdictions', BJurisdictionSchema),
        districts: await expand.rows('districts', BDistrictSchema),
        district_fallbacks: await expand.rows('district_fallbacks', BDistrictFallbackSchema),
        geometry: await expand.rows('geometry', BGeometrySchema),
        office_refs: await expand.rows(OFFICE_REFS_FILE, OfficeRefRowSchema),
      },
      deadlines: {
        meta: deadlines.meta,
        filing_tracks: await deadlines.rows('filing_tracks', BFilingTrackSchema),
        facts: await deadlines.rows('facts', FactSchema),
      },
      people: {
        meta: people.meta,
        people: await people.rows('people', BPersonSchema),
        person_aliases: await people.rows('person_aliases', BPersonAliasSchema),
        officeholders: await people.rows('officeholders', BOfficeholderSchema),
        legislative_committees: await people.rows(
          'legislative_committees',
          BLegislativeCommitteeSchema,
        ),
        committee_memberships: await people.rows(
          'committee_memberships',
          BCommitteeMembershipSchema,
        ),
        assets: await people.rows('assets', AssetRowSchema),
        party_labels: await people.rows(PARTY_LABELS_FILE, PartyLabelRowSchema),
      },
      local: {
        meta: local.meta,
        people: await local.rows('people', BPersonSchema),
        person_aliases: await local.rows('person_aliases', BPersonAliasSchema),
        officeholders: await local.rows('officeholders', BOfficeholderSchema),
        facts: await local.rows('facts', FactSchema),
        assets: await local.rows('assets', AssetRowSchema),
        directory_funnel: await readOptionalDirectoryFunnel(ctx, local, state),
      },
      derive: {
        meta: derive.meta,
        people: await derive.rows(S10_DERIVE_FILES.people, BPersonSchema),
        person_aliases: await derive.rows(S10_DERIVE_FILES.personAliases, BPersonAliasSchema),
        officeholders: await derive.rows(S10_DERIVE_FILES.officeholders, BOfficeholderSchema),
        result_starts: await derive.rows(S10_DERIVE_FILES.resultStarts, ResultStartRowSchema),
        facts: await derive.rows(S10_DERIVE_FILES.facts, DerivedFactSchema),
        superseded_sourced: await derive.rows(
          S10_DERIVE_FILES.supersededSourced,
          SupersededSourcedRowSchema,
        ),
        seat_states: await derive.rows(S10_DERIVE_FILES.seatStates, SeatStateRowSchema),
        turnover_evidence: await derive.rows(
          S10_DERIVE_FILES.turnoverEvidence,
          TurnoverEvidenceRowSchema,
        ),
      },
      extractFacts: await extract.rows(S06_EXTRACT_FILES.facts, FactSchema),
      notices: await extract.rows(S06_EXTRACT_FILES.notices, NoticeRowSchema),
      extraction: extractionCounts(extract.meta),
      blockedHosts: [...hosts].sort(byteOrder),
    };
  } catch (error) {
    if (!(error instanceof StageFileInvalid)) throw error;
    recordHeld(error, 'core');
    return { input: null, held };
  }

  const results = await stageReader(ctx, 's07-results', state);
  const money = await stageReader(ctx, 's07-money', state);
  const lean = await stageReader(ctx, 's11-lean', state);
  const registration = await stageReader(ctx, 's07-registration', state);
  const forms = await stageReader(ctx, 's12-forms', state);
  const financeReports = await stageReader(ctx, 's05-finance-reports', state);
  const campaignLinks = await stageReader(ctx, 's08-campaign-links', state);
  const contactPoints = await stageReader(ctx, CONTACT_POINTS_STAGE, state);
  const resultsInput = await readAdditive<NonNullable<StateInputs['results']>>(
    async () => ({ meta: results.meta, results: await results.rows('results', BResultSchema) }),
    { meta: null, results: [] },
  );
  const moneyInput = await readAdditive<NonNullable<StateInputs['money']>>(
    async () => ({ meta: money.meta, facts: await money.rows('facts', FactSchema) }),
    { meta: null, facts: [] },
  );
  const leanInput = await readAdditive<NonNullable<StateInputs['lean']>>(
    async () => ({ meta: lean.meta, facts: await lean.rows('facts', FactSchema) }),
    { meta: null, facts: [] },
  );
  const registrationInput = await readAdditive<NonNullable<StateInputs['registration']>>(
    async () => ({
      meta: registration.meta,
      district_registrations: await registration.rows(
        'district_registrations',
        BDistrictRegistrationSchema,
      ),
      coverage: await registration.rows('coverage', CoverageRowSchema),
      facts: await registration.rows('facts', FactSchema),
    }),
    { meta: null, district_registrations: [], coverage: [], facts: [] },
  );
  const formsInput = await readAdditive<NonNullable<StateInputs['forms']>>(
    async () => ({ meta: forms.meta, forms: await forms.rows('forms', BFormSchema) }),
    { meta: null, forms: [] },
  );
  const financeReportsInput = await readAdditive<NonNullable<StateInputs['financeReports']>>(
    async () => ({
      meta: financeReports.meta,
      finance_report_deadlines: await financeReports.rows(
        S05_FINANCE_FILES.reports,
        BFinanceReportDeadlineSchema,
      ),
    }),
    { meta: null, finance_report_deadlines: [] },
  );
  const campaignLinksInput = await readAdditive<NonNullable<StateInputs['campaignLinks']>>(
    async () => ({
      meta: campaignLinks.meta,
      campaign_links: await campaignLinks.rows(CAMPAIGN_LINKS_FILE, BCampaignLinkSchema),
    }),
    { meta: null, campaign_links: [] },
  );
  const contactPointsInput = await readAdditive<NonNullable<StateInputs['contactPoints']>>(
    async () => ({
      meta: contactPoints.meta,
      contact_points: await contactPoints.rows(CONTACT_POINTS_FILE, BContactPointSchema),
    }),
    { meta: null, contact_points: [] },
  );

  return {
    input: {
      state,
      ...core,
      results: resultsInput,
      money: moneyInput,
      lean: leanInput,
      registration: registrationInput,
      forms: formsInput,
      financeReports: financeReportsInput,
      campaignLinks: campaignLinksInput,
      contactPoints: contactPointsInput,
    },
    held,
  };
}

const NATION = 'US';

// The body-level record count reads only these fields of the records outputs (D-948): each row is
// parsed to them and every other field (a member, a vote, an option, a direction, a party) is
// dropped as it is read.
const BodyRefSchema = z.object({
  source_key: z.string().min(1),
  state: z.string().nullable(),
  office_type_ids: z.array(z.string().min(1)),
  jurisdiction_key: z.string().min(1).nullable(),
  sort: z.int(),
});
const RollCallRefSchema = z.object({
  source_key: z.string().min(1),
  body_key: z.string().min(1),
  measure_key: z.string().min(1),
  vote_date: IsoDateSchema,
});
const LabelRefSchema = z.object({
  measure_key: z.string().min(1),
  issue_id: z.string().min(1),
  status: z.enum(['tagged', 'audited', 'withdrawn']),
});

/** One scope's body-level record activity data, keyed by roll-call source key for exact merging. */
export type RecordActivityScope = {
  readonly scope: string;
  readonly bodies: readonly RecordBodyRef[];
  readonly rollCallsByKey: ReadonlyMap<string, RecordActivityRollCall>;
  readonly labels: readonly RecordActivityLabel[];
};

/**
 * Reads one scope's record bodies, roll calls and measure labels, or null when absent/unreadable.
 */
export async function readRecordActivityScope(
  ctx: RunContext,
  scope: string,
): Promise<RecordActivityScope | null> {
  try {
    const snapshot = await readStageMeta(ctx.bucket, RECORDS_STAGE, scope);
    if (snapshot === null) return null;
    const scopeBodies = await loadStageRows(
      ctx,
      RECORDS_STAGE,
      scope,
      'record_bodies',
      BodyRefSchema,
      snapshot,
    );
    const scopeCalls = await loadStageRows(
      ctx,
      RECORDS_STAGE,
      scope,
      'roll_calls',
      RollCallRefSchema,
      snapshot,
    );
    const scopeLabels = await loadStageRows(
      ctx,
      RECORDS_STAGE,
      scope,
      'measure_labels',
      LabelRefSchema,
      snapshot,
    );
    if (scopeBodies === null || scopeCalls === null || scopeLabels === null) return null;
    const rollCallsByKey = new Map<string, RecordActivityRollCall>();
    for (const call of scopeCalls) {
      rollCallsByKey.set(call.source_key, {
        bodyKey: call.body_key,
        date: call.vote_date,
        measureKey: call.measure_key,
      });
    }
    const labels: RecordActivityLabel[] = [];
    for (const label of scopeLabels) {
      labels.push({
        measureKey: label.measure_key,
        issueId: label.issue_id,
        withdrawn: label.status === 'withdrawn',
      });
    }
    return { scope, bodies: scopeBodies, rollCallsByKey, labels };
  } catch (error) {
    if (!(error instanceof StageFileInvalid)) throw error;
    ctx.log.warn('bundle.record_activity_unreadable', { scope });
    return null;
  }
}

/** Merges one or more scopes' record activity into the exact shape `readRecordActivity` returns. */
export function mergeRecordActivityScopes(
  today: string,
  scopes: readonly (RecordActivityScope | null)[],
): RecordActivityRecords | null {
  const present = scopes
    .filter((entry): entry is RecordActivityScope => entry !== null)
    .sort((a, b) => byteOrder(a.scope, b.scope));
  if (present.length === 0) return null;
  const bodies: RecordBodyRef[] = [];
  const rollCalls = new Map<string, RecordActivityRollCall>();
  const labels: RecordActivityLabel[] = [];
  for (const entry of present) {
    appendAll(bodies, entry.bodies);
    for (const [key, value] of entry.rollCallsByKey) {
      rollCalls.set(key, value);
    }
    appendAll(labels, entry.labels);
  }
  return { today, bodies, rollCalls: [...rollCalls.values()], labels };
}

/**
 * The record bodies, roll calls and measure labels of the newest complete records output of each
 * of `scopes`, as the body-level record count reads them (D-948), or null when no scope has one. A
 * scope whose output lacks one of the three files, or does not read, is left out (logged), so its
 * offices' counts are not known rather than wrong. Roll calls are kept once per key.
 */
export async function readRecordActivity(
  ctx: RunContext,
  scopes: readonly string[],
): Promise<RecordActivityRecords | null> {
  const loaded: (RecordActivityScope | null)[] = [];
  for (const scope of [...new Set(scopes)].sort(byteOrder)) {
    loaded.push(await readRecordActivityScope(ctx, scope));
  }
  return mergeRecordActivityScopes(ctx.today, loaded);
}

/**
 * The nation's inputs (D-943): null unless stage 1's complete `US` output holds the `nation` row,
 * or when a nation stage file fails validation (recorded via `onHeld` so the bundle falls back to
 * the last accepted edition's nation rows).
 * Stage 1's `US` coverage counters (the ZIP centroids') are not the nation's, so they are left out.
 */
export async function readNation(
  ctx: RunContext,
  onHeld?: (entry: StageFileHeld) => void,
): Promise<NationInputs | null> {
  try {
    const base = await stageReader(ctx, 's01-base', NATION);
    if (base.meta === null) return null;
    const jurisdictions = (await base.rows('jurisdictions', BJurisdictionSchema)).filter(
      (row) => row.kind === 'nation',
    );
    if (jurisdictions.length === 0) return null;
    const keys = new Set(jurisdictions.map((row) => row.source_key));
    const districts = (await base.rows('districts', BDistrictSchema)).filter((row) =>
      keys.has(row.jurisdiction_key),
    );
    const districtKeys = new Set(districts.map((row) => row.source_key));
    const known = await stageReader(ctx, 's02-known', NATION);
    const people = await stageReader(ctx, 's09-people', NATION);
    const results = await stageReader(ctx, 's07-results', NATION);
    return {
      state: NATION,
      fips: null,
      base: {
        meta: base.meta,
        failure: await newestFailure(ctx, 's01-base', NATION),
        jurisdictions,
        districts,
        district_fallbacks: [],
        geometry: (await base.rows('geometry', BGeometrySchema)).filter((row) =>
          districtKeys.has(row.source_key),
        ),
        coverage: [],
      },
      known: {
        meta: known.meta,
        offices: await known.rows('offices', BOfficeSchema),
        office_powers: await known.rows('office_powers', BOfficePowerSchema),
        people: await known.rows('people', BPersonSchema),
        officeholders: await known.rows('officeholders', BOfficeholderSchema),
        office_refs: [],
        elections: await known.rows('elections', BElectionSchema),
      },
      coops: {
        meta: null,
        jurisdictions: [],
        districts: [],
        district_fallbacks: [],
        geometry: [],
        offices: [],
        office_powers: [],
        people: [],
        officeholders: [],
        office_refs: [],
        facts: [],
      },
      templates: { meta: null, failure: null, output: null, quotes: [] },
      expand: {
        meta: null,
        offices: [],
        office_powers: [],
        elections: [],
        jurisdictions: [],
        districts: [],
        district_fallbacks: [],
        geometry: [],
        office_refs: [],
      },
      deadlines: { meta: null, filing_tracks: [], facts: [] },
      people: {
        meta: people.meta,
        people: await people.rows('people', BPersonSchema),
        person_aliases: await people.rows('person_aliases', BPersonAliasSchema),
        officeholders: await people.rows('officeholders', BOfficeholderSchema),
        assets: await people.rows('assets', AssetRowSchema),
      },
      blockedHosts: [],
      electorContests: await known.rows('elector_contests', BElectorContestSchema),
      electorResults: {
        meta: results.meta,
        rows: await results.rows('elector_results', BElectorContestSchema),
      },
    };
  } catch (error) {
    if (!(error instanceof StageFileInvalid)) throw error;
    const entry: StageFileHeld = {
      state: NATION,
      stage: error.stage,
      file: error.file,
      lineNumber: error.lineNumber,
      message: error.message,
      kind: 'core',
    };
    ctx.log.warn('bundle.stage_file_held', entry);
    onHeld?.(entry);
    return null;
  }
}

/** Static reference lists and monthly flags shared across every state in a bundle run. */
export type BundleStaticInputs = {
  readonly boundarySources: readonly BoundarySource[];
  readonly aiStopped: boolean;
  readonly powerPhrases: readonly PowerPhrasesRow[];
  readonly searchSynonyms: readonly SearchSynonymRow[];
  readonly parties: PartiesFile;
  readonly powers: readonly PowerIssues[];
};

/** Reads the lightweight static data files and monthly AI-stopped flag shared across all states. */
export async function readBundleStaticInputs(ctx: RunContext): Promise<BundleStaticInputs> {
  return {
    boundarySources: await loadBoundarySources(),
    aiStopped: (await readStopped(ctx.bucket, ledgerMonth(ctx.now))) !== null,
    powerPhrases: await loadPowerPhrases(),
    searchSynonyms: await loadSearchSynonyms(),
    parties: await loadParties(),
    powers: (await loadPowers()).map((power) => ({ id: power.id, issues: power.issues })),
  };
}

/** National tables (`zip_centroids`, `given_name_aliases`, Census listing website counts). */
export type BundleNationalTables = {
  readonly zipCentroids: readonly BZipCentroid[];
  readonly zipMeta: StageMeta | null;
  readonly givenNameAliases: readonly BGivenNameAlias[];
  readonly givenNameMeta: StageMeta | null;
  readonly listingWebsites: ReadonlyMap<string, number>;
};

/** Reads the national `US` stage tables and Census listing website counts for `editions`. */
export async function readBundleNationalTables(
  ctx: RunContext,
  editions: ReadonlySet<string>,
): Promise<BundleNationalTables> {
  const zip = await stageReader(ctx, 's01-base', 'US');
  const given = await stageReader(ctx, 's09-people', 'US');
  return {
    zipCentroids: await zip.rows('zip_centroids', BZipCentroidSchema),
    zipMeta: zip.meta,
    givenNameAliases: await given.rows('given_name_aliases', BGivenNameAliasSchema),
    givenNameMeta: given.meta,
    listingWebsites: await listingWebsites(ctx, editions),
  };
}

/** Result of loading a single state's stage outputs for streaming bundle assembly. */
export type ReadOneStateResult = {
  readonly state: string;
  readonly failure: StageFailure | null;
  readonly input: StateInputs | null;
  readonly held: readonly StageFileHeld[];
};

/**
 * Loads one state's complete stage outputs, or returns `input: null` when stage 1 has no complete
 * output or a core stage file failed validation (`held` records diagnostics).
 */
export async function readOneState(
  ctx: RunContext,
  state: string,
  blocked: ReadonlySet<string>,
): Promise<ReadOneStateResult> {
  const [failure, meta] = await Promise.all([
    newestFailure(ctx, 's01-base', state),
    verifiedStageMeta(ctx.bucket, 's01-base', state),
  ]);
  if (meta === null) {
    return { state, failure, input: null, held: [] };
  }
  const res = await readState(ctx, state, meta, failure, blocked);
  return { state, failure, input: res.input, held: res.held };
}

/**
 * The bundle's inputs for `states`: each state with a complete stage 1 output is read whole (a
 * missing output of a later stage reads as empty lists); a state with only a stage 1 failure
 * record is listed as missing; a state with neither is left out.
 */
export async function readInputs(
  ctx: RunContext,
  states: readonly string[],
): Promise<BundleInputs> {
  const blocked = await readBlockedHostsByState(ctx);
  const read: StateInputs[] = [];
  const missing: { state: string; failure: StageFailure }[] = [];
  const heldStageFiles: StageFileHeld[] = [];
  const editions = new Set<string>();
  const snapshots = await readInBatches([...new Set(states)].sort(byteOrder), (state) =>
    readOneState(ctx, state, blocked.get(state) ?? new Set()),
  );
  for (const { state, failure, input, held } of snapshots) {
    heldStageFiles.push(...held);
    if (input === null) {
      if (held.length === 0 && failure !== null) {
        missing.push({ state, failure });
      }
      continue;
    }
    const edition = input.base.meta.datasets[LISTING_DATASET]?.edition;
    if (edition !== undefined) {
      editions.add(edition);
    }
    read.push(input);
  }
  const national = await readBundleNationalTables(ctx, editions);
  const nation = await readNation(ctx, (entry) => heldStageFiles.push(entry));
  const staticInputs = await readBundleStaticInputs(ctx);
  return {
    states: read,
    missing,
    zipCentroids: national.zipCentroids,
    zipMeta: national.zipMeta,
    givenNameAliases: national.givenNameAliases,
    givenNameMeta: national.givenNameMeta,
    listingWebsites: national.listingWebsites,
    boundarySources: staticInputs.boundarySources,
    aiStopped: staticInputs.aiStopped,
    powerPhrases: staticInputs.powerPhrases,
    searchSynonyms: staticInputs.searchSynonyms,
    parties: staticInputs.parties,
    nation,
    powers: staticInputs.powers,
    records: await readRecordActivity(ctx, [NATION, ...read.map((state) => state.state)]),
    ...(heldStageFiles.length > 0 ? { heldStageFiles } : {}),
  };
}
