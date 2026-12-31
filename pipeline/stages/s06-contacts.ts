// Stage 6c (s06-contacts): collects official government contact points from verified federal and
// state open-data directories, matches them against active Census jurisdictions, filters every
// candidate through @citizenrun/shared's contactPointSet and withheld-role rules, and writes
// per-state `contact_points` rows consumed by the full bundle assembler.
//
// Zero-PII rule: refused rows are counted strictly by reason code; no contact value, label,
// quote, or person name is ever logged or emitted in stage checks.
import {
  BElectorContestSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BResultSchema,
} from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { createRefusalTally } from '../contacts/feed-cache.ts';
import type { ContactFeedLoadResult } from '../contacts/feed-cache.ts';
import {
  CONTACT_POINTS_FILE,
  CONTACT_POINTS_STAGE,
  filterContactPoints,
} from '../contacts/filter.ts';
import type { ContactFilterEdition } from '../contacts/filter.ts';
import type { ContactPoint } from '../contacts/schema.ts';
import {
  UNIT_HOMEPAGE_SOURCE_ID,
  extractStateUnitHomePageContacts,
  loadStoredUnitHomePages,
} from '../crawl/unit-contact.ts';
import type { StoredUnitHomePage } from '../crawl/unit-contact.ts';
import { isReadSource, loadSources } from '../lib/data-files.ts';
import type { SourceEntry } from '../lib/data-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import {
  LISTING_DATASET,
  LISTING_EDITION,
  LISTING_ZIP,
  extractCensusGusAddressesFromWorkbook,
  openListingWorkbook,
  readParsedListing,
} from '../sources/census-gus.ts';
import type { ParsedListingRow } from '../sources/census-gus.ts';
import {
  USGS_TOWN_HALLS_SOURCE_ID,
  fetchUsgsTownHalls,
  matchUsgsTownHalls,
} from '../sources/usgs-town-halls.ts';
import type { UsgsCensusUnit, UsgsStructureRow } from '../sources/usgs-town-halls.ts';
import {
  FVAP_SOURCE_ID,
  fetchFvapElectionOffices,
  matchFvapElectionOffices,
} from '../sources/fvap-offices.ts';
import type { FvapCensusUnit, FvapOfficeRow } from '../sources/fvap-offices.ts';
import {
  HUD_PHA_SOURCE_ID,
  fetchHudHousingAuthorities,
  matchHudHousingAuthorities,
} from '../sources/hud-housing-authorities.ts';
import type {
  CensusUnitSummary,
  HudHousingAuthorityRow,
} from '../sources/hud-housing-authorities.ts';
import {
  IMLS_PLS_SOURCE_ID,
  loadImlsLibraryRows,
  matchImlsToCensusLibraryDistricts,
} from '../sources/imls-library-districts.ts';
import type { ImlsLibraryRow } from '../sources/imls-library-districts.ts';
import { loadNces } from '../sources/nces-edge.ts';
import type { F33Crosswalk } from '../sources/nces-edge.ts';
import {
  NCES_SCHOOL_CONTACTS_SOURCE_ID,
  loadCachedNcesSchoolContacts,
  matchNcesSchoolContacts,
} from '../sources/nces-school-contacts.ts';
import type {
  NcesCensusSchoolUnit,
  NcesSchoolContactRow,
} from '../sources/nces-school-contacts.ts';
import {
  ME_CLERK_SOURCE_ID,
  MO_FIRE_SOURCE_ID,
  NJ_MUNI_SOURCE_ID,
  NY_FIRE_SOURCE_ID,
  VT_MUNI_SOURCE_ID,
  fetchMeClerkContacts,
  fetchMoFireDistricts,
  fetchNjMunicipalContacts,
  fetchNyFireDistricts,
  fetchVtMunicipalContacts,
  matchMeClerkContacts,
  matchMoFireDistrictContacts,
  matchNjMunicipalContacts,
  matchNyFireDistrictContacts,
  matchVtMunicipalContacts,
} from '../sources/state-open-data-contacts.ts';
import type {
  StateCensusUnit,
  StateDirectoryContactRow,
} from '../sources/state-open-data-contacts.ts';
import {
  TX_EMINENT_DOMAIN_SOURCE_ID,
  fetchTxEminentDomain,
  matchTxEminentDomainContacts,
} from '../sources/tx-eminent-domain-contacts.ts';
import type { TxCensusUnit, TxEminentDomainRow } from '../sources/tx-eminent-domain-contacts.ts';
import {
  DC_ANC,
  fetchDcAncSeatMailboxes,
  matchDcAncSeatMailboxes,
  type AncSeatMailbox,
} from '../sources/state-local-rosters/dc-anc.ts';
import {
  WA_SAO_SOURCE_ID,
  fetchWaSaoLocalGovernments,
  matchWaSaoContacts,
} from '../sources/wa-sao-contacts.ts';
import type { WaCensusUnit, WaSaoLocalGovRow } from '../sources/wa-sao-contacts.ts';
import { S07_RESULTS_FILES } from './s07-results.ts';
import { loadStageRows } from './shared/stage-io.ts';

/** Non-blocking stage check carrying candidate, kept, and reason-only refusal counts. */
export const CONTACTS_STAGE_CHECK = 'contacts';

/** All official contact-point feed source IDs wired into `s06-contacts`. */
export const S06_CONTACT_SOURCE_IDS = [
  LISTING_DATASET,
  USGS_TOWN_HALLS_SOURCE_ID,
  FVAP_SOURCE_ID,
  NCES_SCHOOL_CONTACTS_SOURCE_ID,
  HUD_PHA_SOURCE_ID,
  IMLS_PLS_SOURCE_ID,
  TX_EMINENT_DOMAIN_SOURCE_ID,
  WA_SAO_SOURCE_ID,
  NY_FIRE_SOURCE_ID,
  MO_FIRE_SOURCE_ID,
  NJ_MUNI_SOURCE_ID,
  VT_MUNI_SOURCE_ID,
  ME_CLERK_SOURCE_ID,
  DC_ANC.key,
  UNIT_HOMEPAGE_SOURCE_ID,
] as const;

type SourceRow = Pick<SourceEntry, 'id' | 'forbidden' | 'adapter' | 'link_only'>;

export type S06ContactsDeps = {
  readonly sources?: () => Promise<readonly SourceRow[]>;
  readonly loadF33?: (ctx: RunContext) => Promise<F33Crosswalk | null>;
  readonly loadCensusGusAddresses?: (
    ctx: RunContext,
    edition: string,
  ) => Promise<readonly ContactPoint[]>;
  readonly fetchUsgsTownHalls?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<UsgsStructureRow>>;
  readonly fetchFvap?: (ctx: RunContext) => Promise<ContactFeedLoadResult<FvapOfficeRow>>;
  readonly loadNcesContacts?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<NcesSchoolContactRow>>;
  readonly fetchHud?: (ctx: RunContext) => Promise<readonly HudHousingAuthorityRow[]>;
  readonly loadImls?: (ctx: RunContext) => Promise<readonly ImlsLibraryRow[] | null>;
  readonly fetchTxEminentDomain?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<TxEminentDomainRow>>;
  readonly fetchWaSao?: (ctx: RunContext) => Promise<ContactFeedLoadResult<WaSaoLocalGovRow>>;
  readonly fetchNyFire?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<StateDirectoryContactRow>>;
  readonly fetchMoFire?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<StateDirectoryContactRow>>;
  readonly fetchNjMuni?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<StateDirectoryContactRow>>;
  readonly fetchVtMuni?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<StateDirectoryContactRow>>;
  readonly fetchMeClerks?: (
    ctx: RunContext,
  ) => Promise<ContactFeedLoadResult<StateDirectoryContactRow>>;
  readonly fetchDcAncMailboxes?: (ctx: RunContext) => Promise<readonly AncSeatMailbox[]>;
  readonly loadUnitHomePages?: (
    ctx: RunContext,
    state: string,
    jurisdictions: readonly BJurisdiction[],
  ) => Promise<readonly StoredUnitHomePage[]>;
};

type MemoizedNationalFeeds = {
  f33?: Promise<F33Crosswalk | null>;
  usgs?: Promise<ContactFeedLoadResult<UsgsStructureRow> | null>;
  fvap?: Promise<ContactFeedLoadResult<FvapOfficeRow> | null>;
  nces?: Promise<ContactFeedLoadResult<NcesSchoolContactRow> | null>;
  hud?: Promise<readonly HudHousingAuthorityRow[] | null>;
  imls?: Promise<readonly ImlsLibraryRow[] | null>;
  listings: Map<string, Promise<ReadonlyMap<string, ParsedListingRow>>>;
  censusGusAddresses: Map<string, Promise<readonly ContactPoint[] | null>>;
};

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

function errorClassOf(error: unknown): string {
  return error instanceof Error ? error.name.slice(0, 80) : 'UnknownError';
}

function canReadSource(sourceId: string, sources: readonly SourceRow[]): boolean {
  const row = sources.find((entry) => entry.id === sourceId);
  return row !== undefined && isReadSource(row);
}

function mergeTally(
  target: ReturnType<typeof createRefusalTally>,
  counts: Readonly<Record<string, number>>,
): void {
  for (const [reason, count] of Object.entries(counts)) {
    for (let i = 0; i < count; i += 1) {
      target.add(reason);
    }
  }
}

function pid6Of(sourceKey: string): string | null {
  if (!sourceKey.startsWith('census:')) return null;
  const raw = sourceKey.slice('census:'.length);
  return /^\d{6}$/.test(raw) ? raw : null;
}

function censusTabForKind(kind: BJurisdiction['kind']): string | undefined {
  switch (kind) {
    case 'special_district':
      return 'Special District';
    case 'school_district':
      return 'School District';
    case 'county':
    case 'city':
    case 'township':
      return 'General Purpose';
    case 'coop':
    case 'nation':
    case 'party':
    case 'state':
      return undefined;
  }
}

function buildUnitViews(
  jurisdictions: readonly BJurisdiction[],
  listingByPid6: ReadonlyMap<string, ParsedListingRow>,
  f33: F33Crosswalk | null,
): {
  readonly fvapUnits: FvapCensusUnit[];
  readonly ncesUnits: NcesCensusSchoolUnit[];
  readonly summaryUnits: CensusUnitSummary[];
  readonly txUnits: TxCensusUnit[];
  readonly waUnits: WaCensusUnit[];
  readonly stateUnits: StateCensusUnit[];
  readonly usgsUnits: UsgsCensusUnit[];
} {
  const countyNameByKey = new Map<string, string>();
  for (const j of jurisdictions) {
    if (j.kind === 'county') {
      countyNameByKey.set(j.source_key, j.name);
    }
  }

  const fvapUnits: FvapCensusUnit[] = [];
  const ncesUnits: NcesCensusSchoolUnit[] = [];
  const summaryUnits: CensusUnitSummary[] = [];
  const txUnits: TxCensusUnit[] = [];
  const waUnits: WaCensusUnit[] = [];
  const stateUnits: StateCensusUnit[] = [];
  const usgsUnits: UsgsCensusUnit[] = [];

  for (const j of jurisdictions) {
    const pid6 = pid6Of(j.source_key);
    if (pid6 === null) continue;
    const listing = listingByPid6.get(pid6);
    const active = listing?.active ?? true;
    if (!active) continue;

    const countyName =
      listing?.county_area_name ??
      (j.parent_key !== null ? (countyNameByKey.get(j.parent_key) ?? null) : null);
    const zip = listing?.zip ?? null;
    const website = j.website ?? listing?.web_address ?? null;
    const functionName = listing?.function_name ?? null;
    const tab = listing?.tab ?? censusTabForKind(j.kind);

    const common = {
      pid6,
      unit_name: j.name,
      kind: j.kind,
      state: j.state,
      county_name: countyName,
      zip,
      website,
      active: true,
    };

    fvapUnits.push({
      ...common,
      fips_state: listing?.fips_state ?? null,
      fips_county: listing?.fips_county ?? null,
      fips_place: listing?.fips_place ?? null,
    });
    txUnits.push(common);
    waUnits.push(common);
    stateUnits.push({
      ...common,
      function_name: functionName,
    });
    usgsUnits.push({
      pid6,
      unit_name: j.name,
      kind: j.kind,
      state: j.state,
      zip,
      active: true,
    });
    summaryUnits.push({
      pid6,
      unit_name: j.name,
      state: j.state,
      zip,
      ...(tab !== undefined ? { tab } : {}),
      function_name: functionName,
      active: true,
    });

    if (j.kind === 'school_district' && f33 !== null) {
      const f33Row = f33.rows.get(pid6);
      if (f33Row !== undefined) {
        ncesUnits.push({
          pid6,
          leaid: f33Row.leaid,
          unit_name: j.name,
          state: j.state,
          website,
          active: true,
        });
      }
    }
  }

  return { fvapUnits, ncesUnits, summaryUnits, txUnits, waUnits, stateUnits, usgsUnits };
}

async function safeLoadFeed<T>(
  ctx: RunContext,
  sourceId: string,
  loader: () => Promise<T>,
): Promise<T | null> {
  try {
    return await loader();
  } catch (error) {
    ctx.log.warn('s06_contacts.feed_failed', {
      source_id: sourceId,
      error_class: errorClassOf(error),
    });
    return null;
  }
}

function dedupeContactPoints(candidates: readonly ContactPoint[]): ContactPoint[] {
  const byKey = new Map<string, ContactPoint>();
  for (const point of candidates) {
    if (!byKey.has(point.source_key)) {
      byKey.set(point.source_key, point);
    }
  }
  return [...byKey.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
}

async function defaultLoadCensusGusAddresses(
  ctx: RunContext,
  edition: string,
): Promise<readonly ContactPoint[]> {
  const zipKey = bucketKeys.dataset(LISTING_DATASET, edition, LISTING_ZIP);
  if ((await ctx.bucket.head(zipKey)) === null) {
    return [];
  }
  const workbook = await openListingWorkbook(ctx, zipKey);
  try {
    return await extractCensusGusAddressesFromWorkbook(workbook, { checkedAt: ctx.today });
  } finally {
    workbook.destroy();
  }
}

/** Creates the `s06-contacts` stage module with injectable feed loaders for deterministic tests. */
export function makeS06Contacts(deps: S06ContactsDeps = {}): StageModule {
  const loadSourceRows = deps.sources ?? loadSources;
  const loadF33 = deps.loadF33 ?? (async (ctx: RunContext) => (await loadNces(ctx)).f33);
  const loadCensusGus = deps.loadCensusGusAddresses ?? defaultLoadCensusGusAddresses;
  const fetchUsgs = deps.fetchUsgsTownHalls ?? ((ctx: RunContext) => fetchUsgsTownHalls(ctx));
  const fetchFvap = deps.fetchFvap ?? ((ctx: RunContext) => fetchFvapElectionOffices(ctx));
  const loadNcesContacts =
    deps.loadNcesContacts ?? ((ctx: RunContext) => loadCachedNcesSchoolContacts(ctx));
  const fetchHud = deps.fetchHud ?? ((ctx: RunContext) => fetchHudHousingAuthorities(ctx));
  const loadImls = deps.loadImls ?? ((ctx: RunContext) => loadImlsLibraryRows(ctx));
  const fetchTx = deps.fetchTxEminentDomain ?? ((ctx: RunContext) => fetchTxEminentDomain(ctx));
  const fetchWa = deps.fetchWaSao ?? ((ctx: RunContext) => fetchWaSaoLocalGovernments(ctx));
  const fetchNy = deps.fetchNyFire ?? ((ctx: RunContext) => fetchNyFireDistricts(ctx));
  const fetchMo = deps.fetchMoFire ?? ((ctx: RunContext) => fetchMoFireDistricts(ctx));
  const fetchNj = deps.fetchNjMuni ?? ((ctx: RunContext) => fetchNjMunicipalContacts(ctx));
  const fetchVt = deps.fetchVtMuni ?? ((ctx: RunContext) => fetchVtMunicipalContacts(ctx));
  const fetchMe = deps.fetchMeClerks ?? ((ctx: RunContext) => fetchMeClerkContacts(ctx));
  const fetchDcAnc =
    deps.fetchDcAncMailboxes ?? ((ctx: RunContext) => fetchDcAncSeatMailboxes(ctx));
  const loadUnitHomePages =
    deps.loadUnitHomePages ??
    ((ctx: RunContext, state: string, jurisdictions: readonly BJurisdiction[]) =>
      loadStoredUnitHomePages(ctx, state, jurisdictions));

  const memoByCtx = new WeakMap<RunContext, MemoizedNationalFeeds>();
  let cachedSources: Promise<readonly SourceRow[]> | null = null;

  function sourcesOnce(): Promise<readonly SourceRow[]> {
    cachedSources ??= loadSourceRows();
    return cachedSources;
  }

  function memoOf(ctx: RunContext): MemoizedNationalFeeds {
    let entry = memoByCtx.get(ctx);
    if (entry === undefined) {
      entry = { listings: new Map(), censusGusAddresses: new Map() };
      memoByCtx.set(ctx, entry);
    }
    return entry;
  }

  async function listingEditionForState(ctx: RunContext, state: string): Promise<string | null> {
    const meta = await readStageMeta(ctx.bucket, 's01-base', state);
    return meta?.datasets[LISTING_DATASET]?.edition ?? null;
  }

  async function censusGusAddressesForEdition(
    ctx: RunContext,
    edition: string,
  ): Promise<readonly ContactPoint[] | null> {
    const memo = memoOf(ctx);
    let promise = memo.censusGusAddresses.get(edition);
    if (promise === undefined) {
      promise = safeLoadFeed(ctx, LISTING_DATASET, () => loadCensusGus(ctx, edition));
      memo.censusGusAddresses.set(edition, promise);
    }
    return promise;
  }

  async function listingForState(
    ctx: RunContext,
    state: string,
  ): Promise<ReadonlyMap<string, ParsedListingRow>> {
    const meta = await readStageMeta(ctx.bucket, 's01-base', state);
    const edition = meta?.datasets[LISTING_DATASET]?.edition;
    if (edition === undefined) return new Map();

    const memo = memoOf(ctx);
    let promise = memo.listings.get(edition);
    if (promise === undefined) {
      promise = (async () => {
        const map = new Map<string, ParsedListingRow>();
        try {
          for await (const row of readParsedListing(ctx, edition)) {
            if (!map.has(row.pid6)) {
              map.set(row.pid6, row);
            }
          }
        } catch (error) {
          ctx.log.warn('s06_contacts.listing_unavailable', {
            edition,
            error_class: errorClassOf(error),
          });
        }
        return map;
      })();
      memo.listings.set(edition, promise);
    }
    return promise;
  }

  return {
    id: CONTACT_POINTS_STAGE,
    milestone: 6,
    blockingChecks: [],
    states() {
      return Promise.resolve(PIPELINE_STATES.map((row) => row.code));
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const jurisdictions =
        (await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)) ?? [];
      if (jurisdictions.length === 0) {
        const files = [await opts.out.writeRows(CONTACT_POINTS_FILE, [])];
        return {
          files,
          checks: [
            {
              name: CONTACTS_STAGE_CHECK,
              passed: true,
              detail: 'jurisdictions_missing=1 kept=0 refused=0',
            },
          ],
          datasets: {},
        };
      }

      const [
        sources,
        listingEdition,
        listingByPid6,
        offices,
        people,
        officeholders,
        results,
        electorContests,
      ] = await Promise.all([
        sourcesOnce(),
        listingEditionForState(ctx, state),
        listingForState(ctx, state),
        loadStageRows(ctx, 's04-expand', state, 'offices', BOfficeSchema).then((r) => r ?? []),
        loadStageRows(ctx, 's09-people', state, 'people', BPersonSchema).then((r) => r ?? []),
        loadStageRows(ctx, 's09-people', state, 'officeholders', BOfficeholderSchema).then(
          (r) => r ?? [],
        ),
        loadStageRows(ctx, 's07-results', state, S07_RESULTS_FILES.results, BResultSchema).then(
          (r) => r ?? [],
        ),
        loadStageRows(ctx, 's02-known', state, 'elector_contests', BElectorContestSchema).then(
          (r) => r ?? [],
        ),
      ]);

      const memo = memoOf(ctx);
      memo.f33 ??= safeLoadFeed(ctx, 'nces-f33', () => loadF33(ctx));
      const f33 = await memo.f33;

      const units = buildUnitViews(jurisdictions, listingByPid6, f33);
      const stateOwnerKeys = new Set(jurisdictions.map((j) => j.source_key));
      const candidates: ContactPoint[] = [];
      const feedRefusals = createRefusalTally();
      const feedCounts: Record<string, number> = {};

      // 0. Nationwide Census GUS workbook postal addresses (PO Boxes as mailing address and
      //    verified public-building streets; memoized across states).
      if (canReadSource(LISTING_DATASET, sources)) {
        const gusEdition = listingEdition ?? LISTING_EDITION;
        const allGus = await censusGusAddressesForEdition(ctx, gusEdition);
        if (allGus !== null && allGus.length > 0) {
          const stateGus = allGus.filter((point) => stateOwnerKeys.has(point.owner_key));
          if (stateGus.length > 0) {
            candidates.push(...stateGus);
            feedCounts[LISTING_DATASET] = stateGus.length;
          }
        }
      }

      // 1. Nationwide FVAP official election offices.
      if (canReadSource(FVAP_SOURCE_ID, sources)) {
        memo.fvap ??= safeLoadFeed(ctx, FVAP_SOURCE_ID, () => fetchFvap(ctx));
        const loaded = await memo.fvap;
        if (loaded !== null && loaded.rows.length > 0) {
          const stateRows = loaded.rows.filter((row) => row.state === state);
          if (stateRows.length > 0) {
            const matched = matchFvapElectionOffices(stateRows, units.fvapUnits, {
              checkedAt: loaded.checkedAt,
            });
            candidates.push(...matched.contacts);
            mergeTally(feedRefusals, matched.refusedByReason);
            feedCounts[FVAP_SOURCE_ID] = matched.contacts.length;
          }
        }
      }

      // 2. Nationwide NCES CCD LEA official school district contacts (LEAID crosswalk join only).
      if (canReadSource(NCES_SCHOOL_CONTACTS_SOURCE_ID, sources) && units.ncesUnits.length > 0) {
        memo.nces ??= safeLoadFeed(ctx, NCES_SCHOOL_CONTACTS_SOURCE_ID, () =>
          loadNcesContacts(ctx),
        );
        const loaded = await memo.nces;
        if (loaded !== null && loaded.rows.length > 0) {
          const stateRows = loaded.rows.filter((row) => row.state === state);
          if (stateRows.length > 0) {
            const matched = matchNcesSchoolContacts(stateRows, units.ncesUnits, {
              checkedAt: loaded.checkedAt,
            });
            candidates.push(...matched.contacts);
            mergeTally(feedRefusals, matched.refusedByReason);
            feedCounts[NCES_SCHOOL_CONTACTS_SOURCE_ID] = matched.contacts.length;
          }
        }
      }

      // 3. Nationwide HUD Public Housing Authorities (office-level agency columns only).
      if (canReadSource(HUD_PHA_SOURCE_ID, sources)) {
        memo.hud ??= safeLoadFeed(ctx, HUD_PHA_SOURCE_ID, () => fetchHud(ctx));
        const rows = await memo.hud;
        if (rows !== null && rows.length > 0) {
          const stateRows = rows.filter((row) => row.state === state);
          if (stateRows.length > 0) {
            const matched = matchHudHousingAuthorities(stateRows, units.summaryUnits, {
              checkedAt: ctx.today,
            });
            candidates.push(...matched.contacts);
            feedCounts[HUD_PHA_SOURCE_ID] = matched.contacts.length;
          }
        }
      }

      // 4. Nationwide IMLS Public Libraries Survey (Census library special districts only).
      if (canReadSource(IMLS_PLS_SOURCE_ID, sources)) {
        memo.imls ??= safeLoadFeed(ctx, IMLS_PLS_SOURCE_ID, () => loadImls(ctx));
        const rows = await memo.imls;
        if (rows !== null && rows.length > 0) {
          const stateRows = rows.filter((row) => row.stabr === state);
          if (stateRows.length > 0) {
            const matched = matchImlsToCensusLibraryDistricts(stateRows, units.summaryUnits, {
              checkedAt: ctx.today,
            });
            candidates.push(...matched.contacts);
            feedCounts[IMLS_PLS_SOURCE_ID] = matched.contacts.length;
          }
        }
      }

      // 5. State-specific verified official open-data directories.
      if (state === 'TX' && canReadSource(TX_EMINENT_DOMAIN_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, TX_EMINENT_DOMAIN_SOURCE_ID, () => fetchTx(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchTxEminentDomainContacts(loaded.rows, units.txUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[TX_EMINENT_DOMAIN_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'WA' && canReadSource(WA_SAO_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, WA_SAO_SOURCE_ID, () => fetchWa(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchWaSaoContacts(loaded.rows, units.waUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[WA_SAO_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'NY' && canReadSource(NY_FIRE_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, NY_FIRE_SOURCE_ID, () => fetchNy(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchNyFireDistrictContacts(loaded.rows, units.stateUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[NY_FIRE_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'MO' && canReadSource(MO_FIRE_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, MO_FIRE_SOURCE_ID, () => fetchMo(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchMoFireDistrictContacts(loaded.rows, units.stateUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[MO_FIRE_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'NJ' && canReadSource(NJ_MUNI_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, NJ_MUNI_SOURCE_ID, () => fetchNj(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchNjMunicipalContacts(loaded.rows, units.stateUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[NJ_MUNI_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'VT' && canReadSource(VT_MUNI_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, VT_MUNI_SOURCE_ID, () => fetchVt(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchVtMunicipalContacts(loaded.rows, units.stateUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[VT_MUNI_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'ME' && canReadSource(ME_CLERK_SOURCE_ID, sources)) {
        const loaded = await safeLoadFeed(ctx, ME_CLERK_SOURCE_ID, () => fetchMe(ctx));
        if (loaded !== null && loaded.rows.length > 0) {
          const matched = matchMeClerkContacts(loaded.rows, units.stateUnits, {
            checkedAt: loaded.checkedAt,
          });
          candidates.push(...matched.contacts);
          mergeTally(feedRefusals, matched.refusedByReason);
          feedCounts[ME_CLERK_SOURCE_ID] = matched.contacts.length;
        }
      }

      if (state === 'DC' && canReadSource(DC_ANC.key, sources)) {
        const mailboxes = await safeLoadFeed(ctx, DC_ANC.key, () => fetchDcAnc(ctx));
        if (mailboxes !== null && mailboxes.length > 0) {
          const matched = matchDcAncSeatMailboxes(mailboxes, offices, {
            checkedAt: ctx.today,
          });
          candidates.push(...matched.contacts);
          for (let i = 0; i < matched.unmatched; i += 1) {
            feedRefusals.add('owner_not_found');
          }
          feedCounts[DC_ANC.key] = matched.contacts.length;
        }
      }

      // 6. Stored official government unit home pages (zero additional HTTP requests, largest places first).
      if (canReadSource(UNIT_HOMEPAGE_SOURCE_ID, sources)) {
        const storedHomePages = await safeLoadFeed(ctx, UNIT_HOMEPAGE_SOURCE_ID, () =>
          loadUnitHomePages(ctx, state, jurisdictions),
        );
        if (storedHomePages !== null && storedHomePages.length > 0) {
          const peopleByKey = new Map(people.map((person) => [person.source_key, person.name]));
          const unitByOffice = new Map(
            offices.map((office) => [office.slug, office.jurisdiction_key]),
          );
          const peopleByUnit = new Map<string, Set<string>>();
          for (const holder of officeholders) {
            const name = peopleByKey.get(holder.person_key);
            const unitKey = unitByOffice.get(holder.office_key);
            if (name === undefined || unitKey === undefined) continue;
            let set = peopleByUnit.get(unitKey);
            if (set === undefined) {
              set = new Set<string>();
              peopleByUnit.set(unitKey, set);
            }
            set.add(name);
          }
          const peopleListByUnit = new Map<string, readonly string[]>(
            [...peopleByUnit.entries()].map(([unitKey, names]) => [unitKey, [...names]]),
          );
          const extracted = extractStateUnitHomePageContacts({
            pages: storedHomePages,
            peopleByUnit: peopleListByUnit,
            sourceId: UNIT_HOMEPAGE_SOURCE_ID,
          });
          candidates.push(...extracted.contactPoints);
          for (let i = 0; i < extracted.hijacked; i += 1) {
            feedRefusals.add('hijacked_homepage');
          }
          feedCounts[UNIT_HOMEPAGE_SOURCE_ID] = extracted.contactPoints.length;
        }
      }

      // 7. Nationwide USGS National Structures town halls (layer 39) & courthouses (layer 40).
      //    Evaluated after all other authoritative feeds so any unit whose street address already
      //    differs in another authoritative source holds the USGS map row rather than overwriting.
      if (canReadSource(USGS_TOWN_HALLS_SOURCE_ID, sources) && units.usgsUnits.length > 0) {
        memo.usgs ??= safeLoadFeed(ctx, USGS_TOWN_HALLS_SOURCE_ID, () => fetchUsgs(ctx));
        const loaded = await memo.usgs;
        if (loaded !== null && loaded.rows.length > 0) {
          const stateRows = loaded.rows.filter((row) => row.state === state);
          if (stateRows.length > 0) {
            const matched = matchUsgsTownHalls(stateRows, units.usgsUnits, {
              checkedAt: loaded.checkedAt,
              existingContacts: candidates,
            });
            candidates.push(...matched.contacts);
            mergeTally(feedRefusals, matched.refusedByReason);
            feedCounts[USGS_TOWN_HALLS_SOURCE_ID] = matched.contacts.length;
          }
        }
      }

      const uniqueCandidates = dedupeContactPoints(candidates);
      const edition: ContactFilterEdition = {
        today: ctx.today,
        jurisdictions,
        offices,
        people,
        officeholders,
        results,
        electorContests,
      };
      const filtered = filterContactPoints(uniqueCandidates, edition);
      const files = [await opts.out.writeRows(CONTACT_POINTS_FILE, filtered.kept)];

      // Reason-only counts: never emit contact values, labels, quotes, or person names.
      ctx.log.info('s06_contacts.state', {
        state,
        candidates: uniqueCandidates.length,
        kept: filtered.kept.length,
        filter_refused: filtered.refusedCount,
        filter_refused_by_reason: filtered.refusedByReason,
        feed_refused: feedRefusals.total(),
        feed_refused_by_reason: feedRefusals.snapshot(),
        feeds: feedCounts,
      });

      return {
        files,
        checks: [
          {
            name: CONTACTS_STAGE_CHECK,
            passed: true,
            detail: `candidates=${String(uniqueCandidates.length)} kept=${String(filtered.kept.length)} filter_refused=${String(filtered.refusedCount)} feed_refused=${String(feedRefusals.total())}`,
          },
        ],
        datasets: {},
      };
    },
  };
}

/** Stage 6c with the repository's verified official contact-point directory feeds. */
export const s06Contacts: StageModule = makeS06Contacts();
