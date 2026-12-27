// Stage 9 (PIPE-people-photos): officeholders with licence-checked photos, statewide holders,
// every person's aliases, every holder's party with its proof (PIPE-party, D-944) and, under `US`,
// the national given-name aliases. A local roster holder stage 9b already merged with its other
// sources is left to stage 9b; the others carry the seat and term end their page states (B4).
import {
  BJurisdictionSchema,
  BOfficeholderSchema,
  BOfficeSchema,
  BPersonSchema,
  BResultSchema,
  looksPersonal,
  nameKey,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type {
  BOfficeholder,
  BPerson,
  BResult,
  FieldMetaRow,
  NameParts,
  PhotoRecord,
} from '@citizenrun/shared';
import { z } from 'zod';
import { contactFreeQuote, termEndDate } from '../extract/holder-details.ts';
import { HolderRowSchema, S06_EXTRACT_FILES } from '../extract/stage6-files.ts';
import type { HolderRow } from '../extract/stage6-files.ts';
import { FILINGS_STAGE, readSourceRows } from '../filings/state-files.ts';
import { bucketKeys } from '../lib/bucket.ts';
import type { ConflictRow } from '../lib/conflicts.ts';
import {
  loadGovernorTerms,
  loadParties,
  loadPhotoTerms,
  loadSources,
  loadStatewideWikidata,
  loadWinnerHolds,
} from '../lib/data-files.ts';
import type { PartiesFile, WinnerHoldEntry } from '../lib/data-files.ts';
import { readStageMeta } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { DataFileError, parseYaml } from '../lib/yaml.ts';
import { CONGRESS_DATASET, loadLegislators, parseLegislatorsCsv } from '../sources/congress.ts';
import {
  DatasetFileMissingError,
  DatasetUnavailableError,
  datasetEntry,
  openDatasetFile,
} from '../sources/dataset.ts';
import {
  FEC_WEBALL_DATASET,
  FecIdsHeaderError,
  WeballArchiveError,
  WeballFormatError,
  fecIdsToBioguide,
  loadWeball,
} from '../sources/fec.ts';
import type { WeballRow } from '../sources/fec.ts';
import { NICKNAMES_DATASET, NicknamesUnpinnedError, loadNicknames } from '../sources/nicknames.ts';
import { loadCommittees } from '../sources/openstates-committees.ts';
import type { CommitteeEntry } from '../sources/openstates-committees.ts';
import {
  LEGISLATURE_PATH,
  OPENSTATES_PEOPLE_DATASET,
  executiveOfficeType,
  isCurrentRole,
  loadExecutives,
  readTarGz,
} from '../sources/openstates-executive.ts';
import type { ExecutivePerson } from '../sources/openstates-executive.ts';
import { loadMunicipalities } from '../sources/openstates-municipalities.ts';
import type { MunicipalityPerson } from '../sources/openstates-municipalities.ts';
import {
  isMichiganStatewideBoardKey,
  readMichiganStatewideBoards,
} from '../sources/state-local-rosters/mi-manual.ts';
import type { MichiganStatewideBoardMember } from '../sources/state-local-rosters/mi-manual.ts';
import { readStatewideElectedList } from '../sources/statewide-elected-list.ts';
import type { IncomingStatewideOfficer } from '../sources/statewide-elected-list.ts';
import {
  WikidataQueryError,
  currentHolders,
  personLabels,
  personMedia,
} from '../sources/wikidata.ts';
import type {
  WikidataHolder,
  WikidataPersonLabel,
  WikidataPersonMedia,
} from '../sources/wikidata.ts';
import { readTemplateOutput } from '../templates/output.ts';
import { namedAmong, samePersonName } from './derive/moved-seats.ts';
import { LaterVoteRowSchema, ListedNameSchema } from './local/later-vote-rows.ts';
import type { LaterVoteRow, ListedName } from './local/later-vote-rows.ts';
import { serviceHistory } from './people/history.ts';
import { PAST_COUNTS, buildHolders, executiveRoleOf, statewideOffices } from './people/holders.ts';
import type { HoldersOutput } from './people/holders.ts';
import { readMayorTerm } from './people/nyc-mayor.ts';
import {
  knownPartyEvidence,
  legislatorPartyEvidence,
  partyCounts,
  partyEvidence,
  partyLabelRows,
  resolveParty,
  weballPartyEvidence,
} from './people/party.ts';
import type { FilingInput, Holding, PartyEvidence } from './people/party.ts';
import { ASSET_PREFIX, photosDetail, resolvePhotos } from './people/photos.ts';
import { ROSTER_COUNTS } from './people/roster.ts';
import { replaceConflicts } from './s02-known.ts';
import { OFFICE_REFS_FILE, OfficeRefRowSchema } from './shared/office-ref.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';
import { PERSON_SOURCES_FILE, PersonSourceRowSchema } from './shared/person-source.ts';
import {
  StageFileInvalid,
  isUnreadable,
  listStageStates,
  loadStageRows,
} from './shared/stage-io.ts';
import { appendAll } from '../lib/arrays.ts';

export const S09_FILES = {
  people: 'people',
  personAliases: 'person_aliases',
  officeholders: 'officeholders',
  legislativeCommittees: 'legislative_committees',
  committeeMemberships: 'committee_memberships',
  assets: 'assets',
  givenNameAliases: 'given_name_aliases',
  /** Stage-internal: the party labels the sources printed, for B-parties (A5). */
  partyLabels: 'party_labels',
} as const;

const NICKNAMES_UNPINNED = 'nicknames_unpinned';
const DATASET_UNAVAILABLE = 'dataset_unavailable';
const WIKIDATA_SOURCE_URL = 'https://query.wikidata.org/';

export type S09Deps = {
  /** The api.data.gov key (OI-datagov-key), from the run's environment; null skips step 2. */
  readonly fecApiKey: (ctx: RunContext) => string | null;
  /** The `nicknames` entry's pinned `names.csv` URL. */
  readonly nicknamesUrl: () => Promise<string>;
  /** The results a source corrects or withdraws; their winners are not kept. */
  readonly winnerHolds?: () => Promise<readonly WinnerHoldEntry[]>;
};

/** One `assets.ndjson.gz` row: a photo file the output's people use. */
export type AssetRow = {
  path: string;
  sha256: string;
  bytes: number;
  width: number;
  height: number;
  content_type: 'image/jpeg';
};

function failed(name: string, detail: string): StageResult {
  return { files: [], checks: [{ name, passed: false, detail }], datasets: {} };
}

async function runNational(
  ctx: RunContext,
  deps: S09Deps,
  opts: Parameters<StageModule['run']>[2],
): Promise<StageResult> {
  let loaded;
  try {
    loaded = await loadNicknames(ctx, await deps.nicknamesUrl());
  } catch (error) {
    if (error instanceof NicknamesUnpinnedError) {
      return failed(NICKNAMES_UNPINNED, 'the nicknames url names no 40-hex commit');
    }
    if (error instanceof DatasetUnavailableError) {
      return failed(`${DATASET_UNAVAILABLE}:${error.dataset}`, error.reason);
    }
    throw error;
  }
  const file = await opts.out.writeRows(S09_FILES.givenNameAliases, loaded.rows);
  return {
    files: [file],
    checks: [
      { name: NICKNAMES_UNPINNED, passed: true, detail: `commit=${loaded.commit}` },
      {
        name: 'given_name_aliases',
        passed: true,
        detail: `rows=${String(loaded.rows.length)} dropped=${String(loaded.dropped)}`,
      },
    ],
    datasets: { [NICKNAMES_DATASET]: datasetEntry(ctx, NICKNAMES_DATASET, loaded.commit) },
  };
}

async function previousPhotos(
  ctx: RunContext,
  state: string,
): Promise<ReadonlyMap<string, PhotoRecord>> {
  let rows: readonly BPerson[] | null;
  try {
    rows = await loadStageRows(ctx, 's09-people', state, S09_FILES.people, BPersonSchema);
  } catch (error) {
    if (error instanceof StageFileInvalid) {
      ctx.log.warn('people.previous_unreadable', { state });
      return new Map();
    }
    throw error;
  }
  const photos = new Map<string, PhotoRecord>();
  for (const person of rows ?? []) {
    if (person.photo !== null) {
      photos.set(person.source_key, person.photo);
    }
  }
  return photos;
}

async function assetRows(ctx: RunContext, people: readonly BPerson[]): Promise<AssetRow[]> {
  const rows = new Map<string, AssetRow>();
  for (const person of people) {
    const photo = person.photo;
    if (photo === null || !photo.asset.startsWith(ASSET_PREFIX)) {
      continue;
    }
    const sha256 = photo.asset.slice(ASSET_PREFIX.length, -'.jpg'.length);
    const key = bucketKeys.asset('photos', sha256, 'jpg');
    if (rows.has(key)) {
      continue;
    }
    const head = await ctx.bucket.head(key);
    if (head === null) {
      // A previous photo whose file is gone is not listed; the bundle writer's integrity check sees it.
      ctx.log.warn('people.asset_missing', { objectKey: key });
      continue;
    }
    rows.set(key, {
      path: key,
      sha256,
      bytes: head.size,
      width: photo.width,
      height: photo.height,
      content_type: 'image/jpeg',
    });
  }
  return [...rows.values()].sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

/** The check a party source that could not be read fails; never blocking (D-944). */
const PARTY_SOURCE_CHECK = 'party_source';

type Check = StageResult['checks'][number];
type Datasets = Record<string, StageResult['datasets'][string]>;

/** A source the party step cannot read: a failed, non-blocking check; any other error is thrown. */
function partySourceUnavailable(error: unknown, dataset: string, checks: Check[]): void {
  if (error instanceof DatasetUnavailableError) {
    checks.push({ name: `${PARTY_SOURCE_CHECK}:${dataset}`, passed: false, detail: error.reason });
    return;
  }
  if (
    error instanceof DatasetFileMissingError ||
    error instanceof WeballFormatError ||
    error instanceof WeballArchiveError ||
    error instanceof FecIdsHeaderError
  ) {
    checks.push({ name: `${PARTY_SOURCE_CHECK}:${dataset}`, passed: false, detail: error.name });
    return;
  }
  throw error;
}

// z.object, not strictObject: only `id` and `party` are read; every other key is dropped at parse.
const LegislatorPartyFileSchema = z.object({
  id: z.string().regex(/^ocd-person\/[0-9a-f-]{36}$/),
  party: z
    .array(z.object({ name: z.string().max(100), end_date: z.unknown().optional() }))
    .max(20)
    .optional(),
});

/** The person file's one current party (entries with no `end_date`); null when none or several. */
export function currentLegislatorParty(text: string): { id: string; label: string } | null {
  let raw: unknown;
  try {
    raw = parseYaml(text, 'legislature');
  } catch (error) {
    if (error instanceof DataFileError) {
      return null;
    }
    throw error;
  }
  const parsed = LegislatorPartyFileSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }
  const labels = new Set(
    (parsed.data.party ?? [])
      .filter((entry) => entry.end_date === undefined || entry.end_date === null)
      .map((entry) => entry.name.replace(/\s+/g, ' ').trim())
      .filter((name) => name !== ''),
  );
  const [label] = [...labels];
  return labels.size === 1 && label !== undefined ? { id: parsed.data.id, label } : null;
}

// Per bucket and run id, as the legislature reader keeps its files.
const legislatorParties = new WeakMap<object, Map<string, Promise<ReadonlyMap<string, string>>>>();

const statewideIncomingCache = new WeakMap<
  object,
  Map<string, Promise<readonly IncomingStatewideOfficer[]>>
>();

/** Reads incoming statewide officers once per run; returns empty array on any read failure. */
function loadIncomingStatewide(ctx: RunContext): Promise<readonly IncomingStatewideOfficer[]> {
  let runs = statewideIncomingCache.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    statewideIncomingCache.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = (async (): Promise<readonly IncomingStatewideOfficer[]> => {
      try {
        const read = await readStatewideElectedList(ctx);
        if (read.kind !== 'ok') return [];
        return read.data.incoming;
      } catch {
        return [];
      }
    })();
    const memo = runs;
    started.catch(() => memo.delete(ctx.runId));
    runs.set(ctx.runId, started);
    pending = started;
  }
  return pending;
}

/**
 * The current party label of every Open States legislator file (A6), by `ocd-person` id, read from
 * the tarball `loadExecutives` stored, once per run.
 */
function loadLegislatorParties(ctx: RunContext): Promise<ReadonlyMap<string, string>> {
  let runs = legislatorParties.get(ctx.bucket);
  if (runs === undefined) {
    runs = new Map();
    legislatorParties.set(ctx.bucket, runs);
  }
  let pending = runs.get(ctx.runId);
  if (pending === undefined) {
    const started = (async () => {
      const executives = await loadExecutives(ctx);
      const out = new Map<string, string>();
      const entries = readTarGz(await openDatasetFile(ctx, executives.key), (path) =>
        LEGISLATURE_PATH.test(path),
      );
      for await (const entry of entries) {
        const found = currentLegislatorParty(Buffer.from(entry.bytes).toString('utf8'));
        if (found !== null && !out.has(found.id)) {
          out.set(found.id, found.label);
        }
      }
      return out;
    })();
    const memo = runs;
    started.catch(() => memo.delete(ctx.runId));
    runs.set(ctx.runId, started);
    pending = started;
  }
  return pending;
}

/** The members' congress-legislators `party` cells and `weball` rows, by bioguide id. */
async function congressParty(
  ctx: RunContext,
  bioguides: ReadonlySet<string>,
  checks: Check[],
  datasets: Datasets,
): Promise<{
  labels: Map<string, string>;
  weball: Map<string, WeballRow[]>;
  fetchedOn: Map<number, string>;
}> {
  const labels = new Map<string, string>();
  const weball = new Map<string, WeballRow[]>();
  const fetchedOn = new Map<number, string>();
  let text: string;
  try {
    text = (await loadLegislators(ctx)).text;
    datasets[CONGRESS_DATASET] = datasetEntry(ctx, CONGRESS_DATASET, ctx.today);
  } catch (error) {
    partySourceUnavailable(error, CONGRESS_DATASET, checks);
    return { labels, weball, fetchedOn };
  }
  const parsed = await parseLegislatorsCsv(text);
  if (parsed.ok) {
    for (const row of parsed.rows) {
      if (bioguides.has(row.bioguide) && row.party !== null) {
        labels.set(row.bioguide, row.party);
      }
    }
  }
  let ids: ReadonlyMap<string, string>;
  try {
    ids = fecIdsToBioguide(text).map;
  } catch (error) {
    partySourceUnavailable(error, CONGRESS_DATASET, checks);
    return { labels, weball, fetchedOn };
  }
  try {
    const loaded = await loadWeball(ctx);
    Object.assign(datasets, loaded.datasets);
    // The day each cycle's file was last fetched or found unchanged (D-968).
    for (const [id, entry] of Object.entries(loaded.datasets)) {
      const cycle = Number(id.slice(`${FEC_WEBALL_DATASET}:`.length));
      const day = [entry.downloaded_on, entry.confirmed_on ?? ''].sort().at(-1) ?? ctx.today;
      fetchedOn.set(cycle, day);
    }
    for (const row of loaded.rows) {
      const bioguide = ids.get(row.candId);
      if (bioguide !== undefined && bioguides.has(bioguide)) {
        const list = weball.get(bioguide) ?? [];
        list.push(row);
        weball.set(bioguide, list);
      }
    }
  } catch (error) {
    partySourceUnavailable(error, FEC_WEBALL_DATASET, checks);
  }
  return { labels, weball, fetchedOn };
}

const SNAPSHOT_FILE = /^([a-z0-9]+(?:-[a-z0-9]+)*)\.snapshot\.json$/;

/**
 * Every candidate list of the state with a `full` snapshot whose files match their `_meta.json`,
 * except the FEC's (a national list, not the election authority's): its rows and printed labels.
 */
async function stateFilings(
  ctx: RunContext,
  state: string,
): Promise<{
  inputs: FilingInput[];
  snapshots: { url: string; labels: readonly string[] }[];
}> {
  const prefix = bucketKeys.stageMeta(FILINGS_STAGE, state).slice(0, -'_meta.json'.length);
  const sources: string[] = [];
  for await (const info of ctx.bucket.list(prefix)) {
    const source = SNAPSHOT_FILE.exec(info.key.slice(prefix.length))?.[1];
    if (source !== undefined && source !== 'fec') {
      sources.push(source);
    }
  }
  sources.sort();
  const inputs: FilingInput[] = [];
  const snapshots: { url: string; labels: readonly string[] }[] = [];
  for (const source of sources) {
    const read = await readSourceRows(ctx.bucket, state, source);
    if (read === null) {
      ctx.log.warn('people.filings_unreadable', { state, source });
      continue;
    }
    snapshots.push({ url: read.snapshot.url, labels: read.snapshot.party_labels });
    for (const row of read.rows) {
      inputs.push({
        row,
        labels: read.snapshot.party_labels,
        checkedAt: read.snapshot.fetched_at,
      });
    }
  }
  return { inputs, snapshots };
}

/** The party step's output: the people with their party and proof, and what the stage writes besides. */
type PartyStep = {
  readonly people: readonly BPerson[];
  readonly conflicts: readonly ConflictRow[];
  readonly labels: ReturnType<typeof partyLabelRows>;
  readonly detail: string;
  readonly checks: readonly Check[];
  readonly datasets: Datasets;
};

function prefixed(counts: Readonly<Record<string, number>>): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counts).map(([name, value]) => [`party_${name}`, value]),
  );
}

/**
 * PIPE-party: every person's evidence from the sources A6 lists, resolved with PIPE-confidence
 * (`keepSources`). A person no evidence covers keeps the party and proof they came with.
 */
async function resolvePeopleParty(
  ctx: RunContext,
  state: string,
  built: HoldersOutput,
  parties: PartiesFile,
  knownHolders: readonly BOfficeholder[],
  results: readonly BResult[],
): Promise<PartyStep> {
  const checks: Check[] = [];
  const datasets: Datasets = {};
  const knownMeta = await readStageMeta(ctx.bucket, 's02-known', state);
  const nowIso = ctx.now.toISOString();
  // Stage 2's party was read when its run finished; never later than this run's start.
  const finished = knownMeta?.finished_at ?? nowIso;
  const knownCheckedAt = Date.parse(finished) < ctx.now.getTime() ? finished : nowIso;

  const holderRows: BOfficeholder[] = [
    ...knownHolders,
    ...((await loadStageRows(ctx, 's02-coops', state, 'officeholders', BOfficeholderSchema)) ?? []),
    ...built.officeholders,
  ];
  const holdings = new Map<string, Holding[]>();
  for (const row of holderRows) {
    if (row.until !== null) {
      continue;
    }
    const list = holdings.get(row.person_key) ?? [];
    if (!list.some((held) => held.officeKey === row.office_key)) {
      list.push({ officeKey: row.office_key, since: row.since });
    }
    holdings.set(row.person_key, list);
  }
  const filings = await stateFilings(ctx, state);

  const bioguides = new Set(
    built.people
      .filter((person) => person.source_key.startsWith('bioguide:'))
      .map((person) => person.source_key.slice('bioguide:'.length)),
  );
  const congress =
    bioguides.size === 0
      ? {
          labels: new Map<string, string>(),
          weball: new Map<string, WeballRow[]>(),
          fetchedOn: new Map<number, string>(),
        }
      : await congressParty(ctx, bioguides, checks, datasets);

  const legislatorKey = (person: BPerson): string | null =>
    person.source_key.startsWith('openstates:') && person.origin.datasets.includes('openstates')
      ? person.source_key.slice('openstates:'.length)
      : null;
  let legislators: ReadonlyMap<string, string> = new Map();
  if (built.people.some((person) => legislatorKey(person) !== null)) {
    try {
      legislators = await loadLegislatorParties(ctx);
      const loaded = await loadExecutives(ctx);
      datasets[OPENSTATES_PEOPLE_DATASET] = {
        ...datasetEntry(ctx, OPENSTATES_PEOPLE_DATASET, loaded.edition),
        edition: loaded.commit,
      };
    } catch (error) {
      partySourceUnavailable(error, OPENSTATES_PEOPLE_DATASET, checks);
    }
  }

  const unmatched = {
    result_name_unmatched: 0,
    filing_name_unmatched: 0,
    result_too_old: 0,
    result_since_unknown: 0,
  };
  const all: PartyEvidence[] = [];
  const conflicts: ConflictRow[] = [];
  const families = new Map<string, number>();
  const people = built.people.map((person): BPerson => {
    const key = person.source_key;
    const bioguide = key.startsWith('bioguide:') ? key.slice('bioguide:'.length) : null;
    const ocd = legislatorKey(person);
    const legislatorLabel = ocd === null ? undefined : legislators.get(ocd);
    const found = partyEvidence({
      person,
      holdings: holdings.get(key) ?? [],
      knownPerson: knownPartyEvidence(person, {
        state,
        checkedAt: knownCheckedAt,
        label: bioguide === null ? null : (congress.labels.get(bioguide) ?? null),
        parties,
      }),
      legislator:
        ocd === null || legislatorLabel === undefined
          ? null
          : legislatorPartyEvidence(ocd, legislatorLabel, { state, checkedAt: nowIso, parties }),
      executive: built.partyEvidence.get(key) ?? [],
      weball:
        bioguide === null
          ? []
          : weballPartyEvidence(congress.weball.get(bioguide) ?? [], {
              checkedAt: (cycle) => `${congress.fetchedOn.get(cycle) ?? ctx.today}T00:00:00.000Z`,
              parties,
            }),
      results,
      filings: filings.inputs,
      parties,
    });
    unmatched.result_name_unmatched += found.counts.result_name_unmatched;
    unmatched.filing_name_unmatched += found.counts.filing_name_unmatched;
    unmatched.result_too_old += found.counts.result_too_old;
    unmatched.result_since_unknown += found.counts.result_since_unknown;
    // People with evidence of each family, for the run's log.
    for (const family of new Set(found.evidence.map((item) => item.family))) {
      families.set(family, (families.get(family) ?? 0) + 1);
    }
    appendAll(all, found.evidence);
    const resolved = resolveParty(key, found.evidence, ctx.now);
    if (resolved.party === null || resolved.meta === null) {
      return person;
    }
    if (resolved.conflict !== null) {
      conflicts.push(resolved.conflict);
    }
    return {
      ...person,
      party: resolved.party,
      field_meta: { ...person.field_meta, party: resolved.meta },
    };
  });
  const counts = { ...partyCounts(people), ...prefixed(unmatched) };
  for (const check of checks) {
    ctx.log.warn('people.party_source_failed', { state, check: check.name, reason: check.detail });
  }
  // Counts only: no key, name or value of a person (D-084).
  ctx.log.info('people.party', {
    state,
    ...counts,
    families: Object.fromEntries(families),
    congress: partyCounts(people.filter((person) => person.source_key.startsWith('bioguide:'))),
  });
  return {
    people,
    conflicts,
    labels: partyLabelRows(all, filings.snapshots, parties),
    detail: Object.entries(counts)
      .map(([name, value]) => `${name}=${String(value)}`)
      .join(' '),
    checks,
    datasets,
  };
}

/** The name key of a person: its parsed first and last name. */
function personNameKey(person: Pick<BPerson, 'name' | 'first_name' | 'last_name'>): string | null {
  if ((person.first_name ?? null) !== null || (person.last_name ?? null) !== null) {
    return nameKey(person.first_name ?? null, person.last_name ?? null);
  }
  const parts = parseName(person.name, 'auto');
  return nameKey(parts.first, parts.last);
}

/** All name-key readings of a person (including two-part/hyphenated surnames). */
function personNameReadings(
  person: Pick<BPerson, 'name' | 'first_name' | 'middle_name' | 'last_name'>,
): readonly string[] {
  const keys = new Set<string>();
  const primary = personNameKey(person);
  if (primary !== null) keys.add(primary);
  if ((person.first_name ?? null) !== null || (person.last_name ?? null) !== null) {
    for (const reading of nameKeyReadings({
      first: person.first_name ?? null,
      middle: person.middle_name ?? null,
      last: person.last_name ?? null,
    })) {
      keys.add(reading);
    }
  }
  for (const reading of nameKeyReadings(parseName(person.name, 'auto'))) {
    keys.add(reading);
  }
  return [...keys];
}

const JUDICIAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'state-appellate-judge',
  'trial-judge',
]);

/** What stage 9b decided on an office whose list is older than its last certified vote. */
type VotedOffice = {
  /** The winners who can still join the holders 9b keeps; null when the vote seats nobody. */
  readonly winners: readonly NameParts[] | null;
  /** The names 9b held back or refused on the office. */
  readonly refused: readonly NameParts[];
};

/**
 * Stage 9b's current local holders of a state, by office: the name keys and the person keys, and
 * what a later vote left of the office.
 */
export type LocalHeld = ReadonlyMap<
  string,
  {
    readonly names: ReadonlySet<string>;
    readonly people: ReadonlySet<string>;
    readonly voted?: VotedOffice;
  }
>;

/** Stage 9b's latest current holders of the state, by office; empty when it has no output. */
export async function localHeld(ctx: RunContext, state: string): Promise<LocalHeld> {
  let people: readonly BPerson[] | null;
  let holders: readonly BOfficeholder[] | null;
  let laterVotes: readonly LaterVoteRow[] | null;
  let listed: readonly ListedName[] | null = null;
  try {
    people = await loadStageRows(ctx, 's09-local', state, 'people', BPersonSchema);
    holders = await loadStageRows(ctx, 's09-local', state, 'officeholders', BOfficeholderSchema);
    laterVotes = await loadStageRows(ctx, 's09-local', state, 'later_votes', LaterVoteRowSchema);
    if (laterVotes !== null) {
      listed = await loadStageRows(ctx, 's09-local', state, 'listed_holders', ListedNameSchema);
    }
  } catch (error) {
    if (isUnreadable(error)) {
      ctx.log.warn('people.local_unreadable', { state });
      return new Map();
    }
    throw error;
  }
  const byKey = new Map((people ?? []).map((person) => [person.source_key, person]));
  const out = new Map<string, { names: Set<string>; people: Set<string>; voted?: VotedOffice }>();
  for (const row of holders ?? []) {
    if (row.until !== null) continue;
    const entry = out.get(row.office_key) ?? {
      names: new Set<string>(),
      people: new Set<string>(),
    };
    entry.people.add(row.person_key);
    const person = byKey.get(row.person_key);
    if (person !== undefined) {
      for (const key of personNameReadings(person)) entry.names.add(key);
    }
    out.set(row.office_key, entry);
  }
  const refusedByOffice = new Map<string, NameParts[]>();
  for (const row of listed ?? []) {
    if (row.office_key === null) continue;
    const names = refusedByOffice.get(row.office_key) ?? [];
    names.push(parseName(row.name, 'auto'));
    refusedByOffice.set(row.office_key, names);
  }
  for (const row of laterVotes ?? []) {
    const decided = row.election_date !== null || row.replaced.length > 0;
    out.set(row.office_key, {
      ...(out.get(row.office_key) ?? { names: new Set<string>(), people: new Set<string>() }),
      voted: {
        winners: decided ? row.winners.map((name) => parseName(name, 'auto')) : null,
        refused: [
          ...[...row.replaced, ...row.moved].map((name) => parseName(name, 'auto')),
          ...(refusedByOffice.get(row.office_key) ?? []),
        ],
      },
    });
  }
  return out;
}

/**
 * B4 on stage 6's local roster holders: a holder stage 9b already holds (the same person key, or the
 * same name on the office) is left to stage 9b, which merged it with its other sources; any other
 * carries its page's proof and the seat and term end the page states (B3), each at medium. A term
 * end given only to the month leaves the column null. On a judicial office stage 9b already
 * populates from CourtListener or a court directory, uncited stage 9 `roster:` and `wikidata:`
 * rows are left to stage 9b (D-315) so they never stack above seat capacity. Likewise, unmatched
 * `roster:` rows that would push a stage 9b-held office over its seat count are withheld. On an
 * office whose list a later vote replaced, a name other than the winners' is withheld, unless its
 * page names them all.
 * A page quote holding a contact value keeps only its part before it that names the holder, and
 * with no such part the proof, and the term end it states, is not used (D-084).
 */
export function applyLocalRosters(input: {
  readonly state: string;
  readonly built: HoldersOutput;
  readonly holderRows: readonly HolderRow[];
  readonly officeRefs: readonly OfficeRefRow[];
  readonly local: LocalHeld;
}): HoldersOutput {
  const refBySlug = new Map<string, OfficeRefRow>();
  for (const ref of input.officeRefs) {
    if (!refBySlug.has(ref.slug)) refBySlug.set(ref.slug, ref);
  }
  const statewide = new Set(
    input.officeRefs
      .filter((ref) => ref.jurisdiction_key === `state:${input.state}`)
      .map((ref) => ref.slug),
  );
  const people = new Map(input.built.people.map((person) => [person.source_key, person]));
  const rowsByOffice = new Map<string, HolderRow[]>();
  for (const row of input.holderRows) {
    if (row.evidence_kind === 'scanned') continue;
    const list = rowsByOffice.get(row.office_key) ?? [];
    list.push(row);
    rowsByOffice.set(row.office_key, list);
  }

  // First identify which unmatched current `roster:` rows would push an office already held by
  // stage 9b over its seat count (e.g. a roster row stage 9b deliberately withheld as over_seats).
  const isRosterInLocal = (row: BOfficeholder): boolean => {
    const held = input.local.get(row.office_key);
    if (held === undefined) return false;
    if (held.people.has(row.person_key)) return true;
    const person = people.get(row.person_key);
    const readings = person === undefined ? [] : personNameReadings(person);
    if (readings.some((k) => held.names.has(k))) return true;
    const ref = refBySlug.get(row.office_key);
    return (
      held.people.size > 0 && ref !== undefined && JUDICIAL_OFFICE_TYPES.has(ref.office_type_id)
    );
  };
  // The names of each page of a crawled holder; a row without its page has the page's address.
  const pageOf = (row: BOfficeholder): string => row.field_meta['person']?.source_url ?? '';
  const pagesNaming = (row: BOfficeholder): readonly (readonly NameParts[])[] => {
    const person = people.get(row.person_key);
    const key = person === undefined ? null : personNameKey(person);
    const pages = new Map<string, { names: NameParts[]; has: boolean }>();
    for (const page of rowsByOffice.get(row.office_key) ?? []) {
      const entry = pages.get(page.url) ?? { names: [], has: false };
      entry.names.push(parseName(page.name, 'auto'));
      entry.has ||= personNameKey({ name: page.name, first_name: null, last_name: null }) === key;
      pages.set(page.url, entry);
    }
    const naming = [...pages.values()].filter((page) => page.has).map((page) => page.names);
    if (naming.length > 0) return naming;
    return [
      input.built.officeholders.flatMap((other) => {
        const named = people.get(other.person_key);
        return other.until === null &&
          other.office_key === row.office_key &&
          other.person_key.startsWith('roster:') &&
          pageOf(other) === pageOf(row) &&
          named !== undefined
          ? [parseName(named.name, 'auto')]
          : [];
      }),
    ];
  };
  // On an office whose list a later vote replaced, a crawled page that names every winner is a list
  // of the new board, and all its names count. Any other page brings in the winners alone, and
  // never a name stage 9b refused.
  const refusedByVote = (row: BOfficeholder): boolean => {
    const voted = input.local.get(row.office_key)?.voted;
    const person = people.get(row.person_key);
    if (voted === undefined || row.until !== null || person === undefined) return false;
    const name = parseName(person.name, 'auto');
    const { winners } = voted;
    if (winners === null) return voted.refused.some((refused) => samePersonName(refused, name));
    if (namedAmong(name, [name], winners)) return false;
    const seats = refBySlug.get(row.office_key)?.seats ?? 1;
    return !(
      winners.length > 0 &&
      winners.length < seats &&
      row.person_key.startsWith('roster:') &&
      pagesNaming(row).some((page) => winners.every((winner) => namedAmong(winner, winners, page)))
    );
  };
  const remainingRosterByOffice = new Map<string, number>();
  for (const row of input.built.officeholders) {
    if (row.until !== null || !row.person_key.startsWith('roster:')) continue;
    if (isRosterInLocal(row) || refusedByVote(row)) continue;
    remainingRosterByOffice.set(
      row.office_key,
      (remainingRosterByOffice.get(row.office_key) ?? 0) + 1,
    );
  }
  const overCapacityRoster = new Set<string>();
  for (const [officeKey, extra] of remainingRosterByOffice) {
    const held = input.local.get(officeKey);
    const ref = refBySlug.get(officeKey);
    if (
      held !== undefined &&
      held.people.size > 0 &&
      ref !== undefined &&
      held.people.size + extra > ref.seats
    ) {
      overCapacityRoster.add(officeKey);
    }
  }

  let left = 0;
  let wikidataLeft = 0;
  let detailed = 0;
  const droppedWikidata = new Set<string>();
  const officeholders: BOfficeholder[] = [];
  for (const row of input.built.officeholders) {
    if (row.until === null && row.person_key.startsWith('wikidata:')) {
      if (refusedByVote(row)) {
        wikidataLeft += 1;
        droppedWikidata.add(row.person_key);
        continue;
      }
      const ref = refBySlug.get(row.office_key);
      const held = input.local.get(row.office_key);
      if (
        ref !== undefined &&
        JUDICIAL_OFFICE_TYPES.has(ref.office_type_id) &&
        held !== undefined &&
        held.people.size > 0
      ) {
        wikidataLeft += 1;
        droppedWikidata.add(row.person_key);
        continue;
      }
      officeholders.push(row);
      continue;
    }
    if (!row.person_key.startsWith('roster:')) {
      officeholders.push(row);
      continue;
    }
    if (
      row.until === null &&
      (isRosterInLocal(row) || refusedByVote(row) || overCapacityRoster.has(row.office_key))
    ) {
      left += 1;
      continue;
    }
    if (statewide.has(row.office_key)) {
      officeholders.push(row);
      continue;
    }
    const person = people.get(row.person_key);
    const key = person === undefined ? null : personNameKey(person);
    const pages = (rowsByOffice.get(row.office_key) ?? [])
      .filter(
        (page) => personNameKey({ name: page.name, first_name: null, last_name: null }) === key,
      )
      .sort((a, b) => (a.url < b.url ? -1 : a.url > b.url ? 1 : 0));
    const first = pages[0];
    if (first === undefined) {
      officeholders.push(row);
      continue;
    }
    const proof = (quote: string): FieldMetaRow => ({
      source_url: first.url,
      quote,
      confidence: 'medium',
      checked_at: first.checked_at,
    });
    const pageQuote = (page: HolderRow, quote: string): string | null =>
      looksPersonal(page.url) ? null : contactFreeQuote(quote, page.name);
    const personQuote = pageQuote(first, first.quote);
    const seatLabel = pages.find((page) => page.seat_label !== undefined)?.seat_label ?? null;
    const seat = seatLabel !== null && looksPersonal(seatLabel) ? null : seatLabel;
    const ended = pages.find((page) => page.term_end !== undefined);
    const endQuote =
      ended === undefined ? null : pageQuote(ended, ended.term_end_quote ?? ended.quote);
    const termEnd =
      ended?.term_end === undefined || endQuote === null ? null : termEndDate(ended.term_end);
    const meta: Record<string, FieldMetaRow> = { ...row.field_meta };
    if (personQuote !== null) meta['person'] ??= proof(personQuote);
    if (termEnd !== null && ended !== undefined && endQuote !== null && row.term_end === null) {
      meta['term_end'] = {
        source_url: ended.url,
        quote: endQuote,
        confidence: 'medium',
        checked_at: ended.checked_at,
      };
    }
    if (seat !== null || termEnd !== null) detailed += 1;
    officeholders.push(
      BOfficeholderSchema.parse({
        ...row,
        seat_label: row.seat_label ?? seat,
        term_end: row.term_end ?? termEnd,
        field_meta: meta,
      }),
    );
  }
  const used = new Set(officeholders.map((row) => row.person_key));
  const kept = (personKey: string) =>
    (!personKey.startsWith('roster:') && !droppedWikidata.has(personKey)) || used.has(personKey);
  return {
    ...input.built,
    people: input.built.people.filter((person) => kept(person.source_key)),
    aliases: input.built.aliases.filter((alias) => kept(alias.person_key)),
    officeholders,
    candidates: input.built.candidates.filter((candidate) => kept(candidate.personKey)),
    counts: {
      ...input.built.counts,
      roster_in_local: left,
      roster_detailed: detailed,
      ...(wikidataLeft > 0 ? { wikidata_in_local: wikidataLeft } : {}),
    },
  };
}

async function runState(
  ctx: RunContext,
  deps: S09Deps,
  state: string,
  opts: Parameters<StageModule['run']>[2],
): Promise<StageResult> {
  const knownPeople = (await loadStageRows(ctx, 's02-known', state, 'people', BPersonSchema)) ?? [];
  const knownSources =
    (await loadStageRows(ctx, 's02-known', state, PERSON_SOURCES_FILE, PersonSourceRowSchema)) ??
    [];
  const coopPeople = (await loadStageRows(ctx, 's02-coops', state, 'people', BPersonSchema)) ?? [];
  const template = await readTemplateOutput(ctx, state);
  // Stage 4's refs find the statewide offices; stage 2's mark the offices that keep their dataset
  // holders when a roster names them.
  const officeRefs = [
    ...((await loadStageRows(ctx, 's04-expand', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ??
      []),
    ...((await loadStageRows(ctx, 's02-known', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []),
    ...((await loadStageRows(ctx, 's02-coops', state, OFFICE_REFS_FILE, OfficeRefRowSchema)) ?? []),
  ];
  const holderRows =
    (await loadStageRows(ctx, 's06-extract', state, S06_EXTRACT_FILES.holders, HolderRowSchema)) ??
    [];
  const jurisdictions =
    (await loadStageRows(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema)) ?? [];
  const offices = statewideOffices(state, template, officeRefs);
  const datasets: Record<string, StageResult['datasets'][string]> = {};

  // The executive files are required when the state has an executive office; committees and
  // municipalities come from the same tarball whenever available.
  const needsExecutives = offices.some(({ entry }) => executiveRoleOf(entry) !== null);
  const wantsOpenStatesTarball =
    needsExecutives ||
    knownPeople.some((person) => person.source_key.startsWith('openstates:')) ||
    officeRefs.some((ref) => ref.jurisdiction_kind === 'city' && ref.office_type_id === 'mayor');
  let executives: readonly ExecutivePerson[] = [];
  let municipalities: readonly MunicipalityPerson[] = [];
  let committees: readonly CommitteeEntry[] = [];
  if (wantsOpenStatesTarball) {
    try {
      const loaded = await loadExecutives(ctx);
      executives = loaded.people.filter((person) => person.state === state);
      const [loadedMunicipalities, loadedCommittees] = await Promise.all([
        loadMunicipalities(ctx),
        loadCommittees(ctx),
      ]);
      municipalities = loadedMunicipalities.people.filter((person) => person.state === state);
      committees = loadedCommittees.committees.filter((committee) => committee.state === state);
      datasets[OPENSTATES_PEOPLE_DATASET] = {
        ...datasetEntry(ctx, OPENSTATES_PEOPLE_DATASET, loaded.edition),
        edition: loaded.commit,
      };
    } catch (error) {
      if (error instanceof DatasetUnavailableError) {
        if (needsExecutives) {
          return failed(`${DATASET_UNAVAILABLE}:${error.dataset}`, error.reason);
        }
        ctx.log.warn('people.openstates_people_unavailable', { state, reason: error.reason });
      } else {
        throw error;
      }
    }
  }

  const wikidata = new Map<string, readonly WikidataHolder[]>();
  let wikidataFailed = 0;
  for (const { entry } of offices) {
    if (entry.wikidata_position === null) {
      continue;
    }
    const role = executiveRoleOf(entry);
    const hasOpenStatesExecutive =
      role !== null &&
      executives.some((person) =>
        person.roles.some(
          (r) => executiveOfficeType(r.type) === role && isCurrentRole(r, ctx.today),
        ),
      );
    // Avoid querying Wikidata when Open States already has a current holder for this role.
    if (hasOpenStatesExecutive) {
      continue;
    }
    try {
      wikidata.set(entry.key, await currentHolders(ctx, entry.wikidata_position));
    } catch (error) {
      if (error instanceof WikidataQueryError) {
        wikidataFailed += 1;
        ctx.log.warn('people.wikidata_failed', { state, reason: error.reason });
        continue;
      }
      throw error;
    }
  }
  if (wikidata.size > 0) {
    datasets.wikidata = {
      edition: ctx.today,
      downloaded_on: ctx.today,
      source_url: WIKIDATA_SOURCE_URL,
    };
  }

  const statewideWikidataFile = await loadStatewideWikidata();
  const statewideWikidata = new Map(
    statewideWikidataFile.entries.map((entry) => [entry.person_id, entry.wikidata_qid]),
  );
  const execQids = executives
    .filter((person) => person.roles.some((r) => isCurrentRole(r, ctx.today)))
    .map((person) => statewideWikidata.get(person.id))
    .filter((qid): qid is string => qid !== undefined);
  let executiveMedia: ReadonlyMap<string, WikidataPersonMedia> = new Map();
  if (execQids.length > 0) {
    try {
      executiveMedia = await personMedia(ctx, execQids);
      datasets.wikidata = {
        edition: ctx.today,
        downloaded_on: ctx.today,
        source_url: WIKIDATA_SOURCE_URL,
      };
    } catch (error) {
      if (error instanceof WikidataQueryError) {
        wikidataFailed += 1;
        ctx.log.warn('people.executive_media_failed', { state, reason: error.reason });
      } else {
        throw error;
      }
    }
  }

  const parties = await loadParties();
  // Office refs do not carry placeholder status. Limit the extra read to states
  // with municipal records, and keep the actual mayor rows for identity checks.
  const municipalOffices =
    municipalities.length === 0
      ? []
      : ((await loadStageRows(ctx, 's04-expand', state, 'offices', BOfficeSchema)) ?? []).filter(
          (office) => office.office_type_id === 'mayor',
        );
  const knownHolders =
    (await loadStageRows(ctx, 's02-known', state, 'officeholders', BOfficeholderSchema)) ?? [];
  const history = await serviceHistory(ctx, state, officeRefs, knownHolders, datasets);
  const hasGovernorOffice = offices.some(({ entry }) => entry.office_type === 'governor');
  const governorTermsFile = await loadGovernorTerms();
  const governorTerms = hasGovernorOffice
    ? governorTermsFile.entries.filter((entry) => entry.state === state)
    : [];
  const resolvedGovernorQids = new Set<string>();
  for (const src of knownSources) {
    if (src.wikidata_qid !== null) resolvedGovernorQids.add(src.wikidata_qid);
  }
  for (const member of history?.currentMembers ?? []) {
    if (member.wikidata !== undefined) resolvedGovernorQids.add(member.wikidata);
  }
  for (const member of history?.pastMembers ?? []) {
    if (member.ids.wikidata !== undefined) resolvedGovernorQids.add(member.ids.wikidata);
  }
  for (const exec of [...executives, ...(history?.pastGovernors ?? [])]) {
    if (exec.wikidataQid !== undefined) resolvedGovernorQids.add(exec.wikidataQid);
    const mapped = statewideWikidata.get(exec.id);
    if (mapped !== undefined) resolvedGovernorQids.add(mapped);
  }
  const openStatesGovSpans = (history?.pastGovernors ?? []).flatMap((gov) =>
    gov.roles.flatMap((r) =>
      executiveOfficeType(r.type) === 'governor' &&
      r.startDate !== null &&
      r.endDate !== null &&
      r.endDate <= ctx.today
        ? [{ since: r.startDate, until: r.endDate }]
        : [],
    ),
  );
  const unresolvedGovernorQids = governorTerms.flatMap((entry) => {
    const entryUntil = entry.until;
    if (
      entryUntil === null ||
      entryUntil > ctx.today ||
      resolvedGovernorQids.has(entry.person_id) ||
      openStatesGovSpans.some((span) => span.since < entryUntil && span.until > entry.since)
    ) {
      return [];
    }
    return [entry.person_id];
  });
  let governorLabels: ReadonlyMap<string, WikidataPersonLabel> = new Map();
  if (unresolvedGovernorQids.length > 0) {
    try {
      governorLabels = await personLabels(ctx, unresolvedGovernorQids);
      if (governorLabels.size > 0) {
        datasets.wikidata = {
          edition: ctx.today,
          downloaded_on: ctx.today,
          source_url: WIKIDATA_SOURCE_URL,
        };
      }
    } catch (error) {
      if (error instanceof WikidataQueryError) {
        wikidataFailed += 1;
        ctx.log.warn('people.governor_labels_failed', { state, reason: error.reason });
      } else {
        throw error;
      }
    }
  }
  const results = (await loadStageRows(ctx, 's07-results', state, 'results', BResultSchema)) ?? [];
  const nycMayorTerm =
    state === 'NY' && municipalities.length > 0
      ? await readMayorTerm(ctx, officeRefs, results, template)
      : null;

  let michiganBoards: readonly MichiganStatewideBoardMember[] = [];
  if (state === 'MI' && offices.some(({ entry }) => isMichiganStatewideBoardKey(entry.key))) {
    try {
      const boardsRead = await readMichiganStatewideBoards(ctx);
      if (boardsRead.kind === 'ok') {
        michiganBoards = boardsRead.members;
      } else {
        ctx.log.warn('people.michigan_boards_unavailable', { state, reason: boardsRead.kind });
      }
    } catch (error) {
      ctx.log.warn('people.michigan_boards_failed', {
        state,
        reason: error instanceof Error ? error.message : 'unknown',
      });
    }
  }

  const incomingStatewide = offices.length > 0 ? await loadIncomingStatewide(ctx) : ([] as const);

  const merged = buildHolders({
    nycMayorTerm,
    ...(history ? { history } : {}),
    governorTerms,
    governorLabels,
    michiganBoards,
    incomingStatewide,
    certifiedResults: results,
    state,
    today: ctx.today,
    now: ctx.now,
    knownPeople,
    knownSources,
    coopPeople,
    template,
    officeRefs,
    executives,
    municipalities,
    municipalOffices,
    jurisdictions,
    committees,
    wikidata,
    statewideWikidata,
    executiveMedia,
    parties,
    holderRows,
    photoTerms: await loadPhotoTerms(),
  });
  const winnerChecks: StageResult['checks'][number][] = [];
  let built = applyLocalRosters({
    state,
    built: merged,
    holderRows,
    officeRefs,
    local: await localHeld(ctx, state),
  });
  if (results.length > 0 && built.people.some(({ source_key: key }) => key.startsWith('roster:'))) {
    const { keepCrawledWinners } = await import('./local/crawled-winners.ts');
    built = await keepCrawledWinners(ctx, winnerChecks, {
      state,
      built,
      officeRefs,
      results,
      template: template?.template ?? null,
      winnerHolds: deps.winnerHolds === undefined ? [] : await deps.winnerHolds(),
    });
  }
  const committeeAlarm = built.committeeUnknownMemberAlarm ?? null;
  if (committeeAlarm !== null) {
    ctx.log.warn('people.committee_members_unknown_alarm', {
      state: committeeAlarm.state,
      total: committeeAlarm.total,
      skipped: committeeAlarm.skipped,
      skippedPercent: committeeAlarm.skippedPercent,
      thresholdPercent: committeeAlarm.thresholdPercent,
      missingPersonCount: committeeAlarm.missingPersonKeys.length,
    });
  }
  const party = await resolvePeopleParty(ctx, state, built, parties, knownHolders, results);
  Object.assign(datasets, party.datasets);
  const outcomes = await resolvePhotos(
    ctx,
    built.candidates,
    await previousPhotos(ctx, state),
    deps.fecApiKey(ctx),
  );
  const photoOf = new Map(outcomes.map((outcome) => [outcome.personKey, outcome.photo]));
  const people = party.people.map((person) =>
    BPersonSchema.parse({ ...person, photo: photoOf.get(person.source_key) ?? null }),
  );
  const assets = await assetRows(ctx, people);

  const files = [
    await opts.out.writeRows(S09_FILES.people, people),
    await opts.out.writeRows(S09_FILES.personAliases, built.aliases),
    await opts.out.writeRows(S09_FILES.officeholders, built.officeholders),
    await opts.out.writeRows(S09_FILES.legislativeCommittees, built.committees),
    await opts.out.writeRows(S09_FILES.committeeMemberships, built.committeeMemberships),
    await opts.out.writeRows(S09_FILES.assets, assets),
    await opts.out.writeRows(S09_FILES.partyLabels, party.labels),
  ];
  // The statewide term ends and the parties whose sources disagree replace the stage's last list;
  // once a state has the file it is rewritten on every run, empty when none is left (D-944).
  if (!opts.dryRun) {
    await replaceConflicts(ctx, 's09-people', state, [...built.conflicts, ...party.conflicts]);
  }
  const count = (name: string) => String(built.counts[name] ?? 0);
  return {
    files,
    checks: [
      { name: 'photos', passed: true, detail: photosDetail(outcomes) },
      {
        name: 'holders',
        passed: true,
        detail:
          `statewide=${count('statewide')} wikidata_ambiguous=${count('wikidata_ambiguous')} ` +
          `executives=${count('executives')} executive_ambiguous=${count('executive_ambiguous')} ` +
          `wikidata=${count('wikidata')} wikidata_failed=${String(wikidataFailed)} ` +
          ROSTER_COUNTS.map((name) => `${name}=${count(name)}`).join(' '),
      },
      {
        name: 'local_rosters',
        passed: true,
        detail: `roster_in_local=${count('roster_in_local')} roster_detailed=${count('roster_detailed')}`,
      },
      ...((built.counts.committee_members_total ?? 0) > 0
        ? [
            {
              name: 'committee_members_linked',
              passed: committeeAlarm === null,
              detail:
                `total=${count('committee_members_total')} skipped=${count('committee_members_skipped')}` +
                (committeeAlarm === null
                  ? ''
                  : ` skipped_percent=${String(committeeAlarm.skippedPercent)} threshold_percent=${String(committeeAlarm.thresholdPercent)}`),
            },
          ]
        : []),
      ...(history
        ? [
            {
              name: 'past_holders',
              passed: true,
              detail:
                PAST_COUNTS.map((name) => name + '=' + count(name)).join(' ') +
                ' district_matches=' +
                String(history.overlap.size),
            },
          ]
        : []),
      ...(state === 'NY'
        ? [
            {
              name: 'nyc_mayor_term',
              passed: true,
              detail:
                `verified=${count('municipal_terms_verified')} conflicts=${count('municipal_term_conflicts')} green_book_election_year=${nycMayorTerm?.directoryElectionYear ?? 'unverified'}` +
                (nycMayorTerm ? ' certified_election_year=2025' : ''),
            },
          ]
        : []),
      { name: 'party', passed: true, detail: party.detail },
      ...party.checks,
      ...winnerChecks,
    ],
    datasets,
  };
}

/** Stage 9 with its key and its nicknames URL given. */
export function makeS09People(deps: S09Deps): StageModule {
  return {
    id: 's09-people',
    milestone: 2,
    blockingChecks: [NICKNAMES_UNPINNED, DATASET_UNAVAILABLE],
    async states(ctx) {
      const found = new Set([
        ...(await listStageStates(ctx, 's02-known')),
        ...(await listStageStates(ctx, 's02-coops')),
        ...(await listStageStates(ctx, 's06-extract')),
      ]);
      found.delete('US');
      return [...[...found].sort(), 'US'];
    },
    run(ctx, state, opts) {
      return state === 'US' ? runNational(ctx, deps, opts) : runState(ctx, deps, state, opts);
    },
  };
}

class NicknamesEntryMissingError extends Error {
  override readonly name = 'NicknamesEntryMissingError';

  constructor() {
    super('data/sources.yaml has no nicknames entry');
  }
}

/** Stage 9 with the run's FEC_API_KEY (read by loadEnv) and the registered nicknames URL. */
export const s09People: StageModule = makeS09People({
  fecApiKey: (ctx) => ctx.env.FEC_API_KEY,
  async nicknamesUrl() {
    const entry = (await loadSources()).find((source) => source.id === NICKNAMES_DATASET);
    if (entry === undefined) {
      throw new NicknamesEntryMissingError();
    }
    return entry.url;
  },
  winnerHolds: () => loadWinnerHolds(),
});
